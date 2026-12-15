/** What a guest sees per view: own projections over the owner's data, read under the share proof
 * (migration 0156), so the database itself refuses every write. Fields are named one by one: no
 * storage location, note, source, account or household data; purchase prices only where allowed. */
import { pageFrom, type PagesWish } from '../infra/page';
import { DEFAULT_CURRENCY } from '../contract/currencies';
import { buildChart, periodFrom } from '../finances';
import { notFound } from '../infra/errorTexts';
import { safeDataPath } from '../infra/dataPath';
import type { SharesContext } from './context';
import type { Guest } from './guest';

type Search = PagesWish & { search?: string | undefined };
type SetSearch = Search & { theme?: string | undefined; sort?: string | undefined };

/** Sorting the guest may ask for; by price would order by the purchase price where no market price is known. */
const GUEST_SORTS = new Set([
  'added_desc',
  'added_asc',
  'name_asc',
  'name_desc',
  'num_asc',
  'num_desc',
  'year_desc',
  'year_asc',
  'qty_desc',
  'qty_asc',
]);

const image = (r: { image_local?: string | null; image_url?: string | null }) => r.image_local || r.image_url || null;
const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const ownerCurrency = (k: SharesContext, g: Guest) =>
  k.settings.userValue(g.owner, 'currency', DEFAULT_CURRENCY).then(String);

type SetRow = Awaited<ReturnType<SharesContext['sets']['readSets']>>['sets'][number];

/** The tile's amount is the purchase price where no market price is known: only a market one leaves. */
function guestSet(s: SetRow, prices: boolean) {
  const market = s.tile_source === 'market' ? amount(s.tile_price) : null;
  return {
    set_number: s.set_number,
    name: s.name,
    year: s.year,
    theme: s.theme,
    pieces: s.pieces,
    minifigs: s.minifigs,
    quantity: s.quantity,
    condition: s.condition,
    conditions: s.conditions,
    market_price: market,
    purchase_price: prices ? amount(s.avg_purchase_price ?? s.max_purchase_price) : null,
    pnl_percent: prices ? amount(s.tile_pnl_pct) : null,
    image: image(s),
  };
}

export async function guestSets(k: SharesContext, g: Guest, q: SetSearch) {
  const sort = q.sort && GUEST_SORTS.has(q.sort) ? q.sort : undefined;
  const r = await k.sets.readSets([g.owner], {
    search: q.search,
    theme: q.theme,
    sort,
    page: q.page,
    page_size: q.page_size,
  });
  return {
    total: r.total,
    currency: await ownerCurrency(k, g),
    themes: r.themes ?? [],
    sets: r.sets.map(s => guestSet(s, g.showPurchasePrices)),
  };
}

/** One set of the owner's; the list query by its number, so the detail carries the same fields as the tile. */
async function heldSet(k: SharesContext, g: Guest, setNumber: string): Promise<SetRow> {
  const r = await k.sets.readSets([g.owner], { search: setNumber, page: 1, page_size: 60 });
  return r.sets.find(x => x.set_number === setNumber) ?? notFound('set_not_found');
}

type InstructionRow = {
  id: number;
  description?: string | null;
  url: string;
  local_path?: string | null;
  is_manual: boolean;
};
const FILE_ROOTS = { catalog: ['/data/instructions/', 'instructions'], own: ['/data/uploads/', 'uploads'] } as const;

/** The file a row names, only under its own table's folder: an own upload never reaches the catalog's
 * route or the other way round, and a path outside the folder names nothing. */
function fileOf(i: InstructionRow): string | null {
  const [prefix, folder] = FILE_ROOTS[i.is_manual ? 'own' : 'catalog'];
  if (!i.local_path?.startsWith(prefix)) return null;
  return safeDataPath(folder, i.local_path.slice(prefix.length).split('/'));
}

/** The owner's own instructions after the catalog's, as his set detail lists them (mergeInstructions). */
export async function guestSetDetail(k: SharesContext, g: Guest, setNumber: string) {
  const s = await heldSet(k, g, setNumber);
  const own = (id: number) => `/api/v2/share/sets/${encodeURIComponent(s.set_number)}/uploads/${id}`;
  return {
    currency: await ownerCurrency(k, g),
    set: guestSet(s, g.showPurchasePrices),
    instructions: (s.instructions as InstructionRow[]).map(i => {
      const hasFile = fileOf(i) !== null;
      return {
        id: i.id,
        description: i.description ?? null,
        // An upload's stored address names the owner's account folder; the guest gets his route instead.
        url: i.is_manual && hasFile ? own(i.id) : i.url,
        has_file: hasFile,
        manual: i.is_manual,
      };
    }),
  };
}

/** The file of one instruction of a shown set, catalog or own (`manual`), as the ids of both count apart;
 * any other id, or one without a file, reads as missing. */
async function guestFile(k: SharesContext, g: Guest, setNumber: string, id: number, manual: boolean) {
  const list = (await heldSet(k, g, setNumber)).instructions as InstructionRow[];
  const row = list.find(x => x.id === id && x.is_manual === manual);
  return (row && fileOf(row)) || notFound('file_not_found');
}

export const guestInstructionFile = (k: SharesContext, g: Guest, setNumber: string, id: number) =>
  guestFile(k, g, setNumber, id, false);
export const guestUploadFile = (k: SharesContext, g: Guest, setNumber: string, id: number) =>
  guestFile(k, g, setNumber, id, true);

type HistoryPoint = { is_purchase_price?: boolean; recorded_at: string };

/** Market prices always; without purchase prices the purchase point and the gain drop out, and the chart
 * is built again from the remaining points. */
export async function guestSetPriceHistory(k: SharesContext, g: Guest, setNumber: string) {
  await heldSet(k, g, setNumber);
  return guestHistory(k, g, setNumber);
}

/** The history of a set the share shows (held or wanted); the caller has checked that it does. */
async function guestHistory(k: SharesContext, g: Guest, setNumber: string) {
  const h = await k.finances.priceHistorySet([g.owner], setNumber, await ownerCurrency(k, g));
  const prices = g.showPurchasePrices;
  const keep = <T extends HistoryPoint>(rows: T[]) => (prices ? rows : rows.filter(p => !p.is_purchase_price));
  const history_new = keep(h.history_new);
  const history_used = keep(h.history_used);
  const by_condition = Object.fromEntries(
    Object.entries(h.by_condition).map(([c, v]) => [
      c,
      {
        market_price: v.market_price,
        purchase_price: prices ? v.purchase_price : null,
        pnl_percent: prices ? v.pnl_percent : null,
      },
    ]),
  );
  const chart = prices
    ? h.chart
    : buildChart(h.chart.values.map(v => ({ name: v.name, rows: v.name === 'U' ? history_used : history_new })));
  return { currency: h.currency, history_new, history_used, by_condition, chart };
}

/** A part or figure as the list shows it, and the owner's sets that hold it; no storage, no owner ids.
 * The header comes from the list read because a loose part belongs to no set. */
export async function guestPart(k: SharesContext, g: Guest, partNumber: string, colorId: number) {
  const list = await guestParts(k, g, { search: partNumber, page: 1, page_size: 60 });
  const p = list.parts.find(x => x.part_number === partNumber && x.color_id === colorId);
  if (!p) notFound();
  const { sets } = await k.inventory.usingSets([g.owner], 'parts', { part_number: partNumber, color_id: colorId });
  return {
    item: {
      number: p.part_number,
      name: p.part_name,
      color_id: p.color_id,
      color_name: p.color_name,
      color_hex: p.color_hex,
      category_name: null,
      quantity: p.quantity,
      image: p.image,
    },
    sets: setsOf(sets),
  };
}

export async function guestMinifig(k: SharesContext, g: Guest, figNumber: string) {
  const list = await guestMinifigs(k, g, { search: figNumber, page: 1, page_size: 60 });
  const f = list.figs.find(x => x.fig_number === figNumber);
  if (!f) notFound();
  const { sets } = await k.inventory.usingSets([g.owner], 'minifigs', { fig_number: figNumber });
  return {
    item: {
      number: f.fig_number,
      name: f.fig_name,
      color_id: null,
      color_name: null,
      color_hex: null,
      category_name: null,
      quantity: f.quantity,
      image: f.image,
    },
    sets: setsOf(sets),
  };
}

type UsingRow = { set_number: string; set_name?: string | null; quantity: number } & Parameters<typeof image>[0];
const setsOf = (rows: UsingRow[]) =>
  rows.map(s => ({ set_number: s.set_number, name: s.set_name ?? null, quantity: s.quantity, image: image(s) }));

export async function guestParts(k: SharesContext, g: Guest, q: Search) {
  const r = await k.parts.readParts([g.owner], { search: q.search, page: q.page, page_size: q.page_size });
  return {
    total: r.total,
    page: r.page_size ? (q.page ?? 1) : 1,
    page_size: r.page_size,
    parts: r.parts.map(p => ({
      part_number: p.part_number,
      part_name: p.part_name,
      color_id: p.color_id,
      color_name: p.color_name,
      color_hex: p.color_hex,
      quantity: p.total_quantity,
      image: p.image_url ?? null,
    })),
  };
}

export async function guestMinifigs(k: SharesContext, g: Guest, q: Search) {
  const r = await k.minifigs.readMinifigs([g.owner], { search: q.search, page: q.page, page_size: q.page_size });
  return {
    total: r.total,
    figs: r.figs.map(f => ({
      fig_number: f.fig_number,
      fig_name: f.fig_name,
      quantity: f.total_quantity ?? f.quantity,
      condition: f.condition,
      image: image(f),
    })),
  };
}

type WantedRow = Awaited<ReturnType<SharesContext['wanted']['wantedItemsOf']>>[number];
const guestWantedItem = (w: WantedRow) => ({
  set_number: w.set_number,
  name: w.name,
  year: w.year,
  pieces: w.num_parts,
  condition: w.condition,
  market_price: amount(w.market_price),
  image: image(w),
});

export async function guestWanted(k: SharesContext, g: Guest, q: Search) {
  const currency = await ownerCurrency(k, g);
  const items = await k.wanted.wantedItemsOf([g.owner], undefined, currency, { search: q.search });
  const { entries, ...page } = pageFrom(items, q);
  return { ...page, currency, items: entries.map(guestWantedItem) };
}

/** A set of the wanted list with its market history: its entries (one per wanted condition) as the list
 * shows them. The owner may hold the set as well, so the history drops purchase points as for a held set. */
export async function guestWantedDetail(k: SharesContext, g: Guest, setNumber: string) {
  const currency = await ownerCurrency(k, g);
  const rows = await k.wanted.wantedItemsOf([g.owner], undefined, currency, { search: setNumber });
  const items = rows.filter(w => w.set_number === setNumber).map(guestWantedItem);
  if (!items.length) notFound('set_not_found');
  return { ...(await guestHistory(k, g, setNumber)), items };
}

/** Market values and their history always; cost basis, gain and purchase prices only if the owner allowed them. */
export async function guestFinances(k: SharesContext, g: Guest, q: PagesWish) {
  const prices = g.showPurchasePrices;
  const overview = await k.finances.financeOverview(g.owner, [g.owner], periodFrom('max'));
  const valuation = await k.finances.valueSets(g.owner, [g.owner]);
  const { entries, ...page } = pageFrom(valuation.sets, q);
  const c = overview.cards;
  return {
    currency: overview.currency,
    as_of: overview.as_of,
    market_value: c.market_value,
    cost_basis: prices ? c.cost_basis : null,
    pnl_amount: prices ? c.pnl_amount : null,
    pnl_percent: prices ? c.pnl_percent : null,
    history: overview.chart.points.map(p => ({ date: p.date, value: p.value })),
    chart: { ...overview.chart, reference_line: prices ? overview.chart.reference_line : null },
    ...page,
    sets: entries.map(s => ({
      set_number: s.set_number,
      name: s.name,
      year: s.year,
      quantity: s.quantity,
      condition: s.condition,
      market_price: amount(s.qty_avg_price),
      value_total: amount(s.value_total),
      purchase_price: prices ? amount(s.purchase_price) : null,
      purchase_total: prices ? amount(s.purchase_total) : null,
      image: image(s),
    })),
  };
}
