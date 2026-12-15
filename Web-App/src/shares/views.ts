/** What a guest sees per view: own projections over the owner's data, read under the share proof
 * (migration 0156), so the database itself refuses every write. Fields are named one by one: no
 * storage location, note, source, account or household data; purchase prices only where allowed.
 * The shapes follow the owner's routes, so the web page draws them with the owner's own code. */
import { pageFrom } from '../infra/page';
import { DEFAULT_CURRENCY } from '../contract/currencies';
import type { Query } from '../contract';
import { buildChart } from '../finances';
import { notFound } from '../infra/errorTexts';
import { safeDataPath } from '../infra/dataPath';
import type { SharesContext } from './context';
import type { Guest } from './guest';

/** By price orders by the purchase price, by purchase date by the purchases: only with purchase prices. */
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
const PRICE_SORTS = new Set(['price_desc', 'price_asc', 'purchase_desc', 'purchase_asc']);

export const image = (r: { image_local?: string | null; image_url?: string | null }) =>
  r.image_local || r.image_url || null;
export const amount = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
/** Only where the owner shows purchase prices; null otherwise. */
export const ifPrices = <T>(g: Guest, v: T): T | null => (g.showPurchasePrices ? v : null);

export const ownerCurrency = (k: SharesContext, g: Guest) =>
  k.settings.userValue(g.owner, 'currency', DEFAULT_CURRENCY).then(String);

type SetRow = Awaited<ReturnType<SharesContext['sets']['readSets']>>['sets'][number];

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

const guestRoute = (setNumber: string, i: InstructionRow) =>
  `/api/v2/share/sets/${encodeURIComponent(setNumber)}/${i.is_manual ? 'uploads' : 'instructions'}/${i.id}`;

/** The owner's instruction shape; a file is named by its guest route, never by the owner's folder. */
function ownerInstruction(setNumber: string, i: InstructionRow) {
  const route = fileOf(i) === null ? null : guestRoute(setNumber, i);
  return {
    id: i.id,
    set_number: setNumber,
    description: i.description ?? null,
    url: i.is_manual && route ? route : i.url,
    local_path: route,
    is_manual: i.is_manual,
  };
}

/** The tile's amount is the purchase price where no market price is known: without purchase prices only
 * a market one leaves, and the gain against the purchase price stays home. */
function guestTile(s: SetRow, g: Guest) {
  const market = s.tile_source === 'market' ? amount(s.tile_price) : null;
  if (g.showPurchasePrices)
    return {
      tile_price: amount(s.tile_price),
      tile_source: s.tile_source,
      tile_pnl_pct: amount(s.tile_pnl_pct),
      tile_value_total: amount(s.tile_value_total),
    };
  return {
    tile_price: market,
    tile_source: market === null ? null : ('market' as const),
    tile_pnl_pct: null,
    tile_value_total: market === null ? null : amount(s.tile_value_total),
  };
}

function guestSet(s: SetRow, g: Guest) {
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
    purchase_price: ifPrices(g, amount(s.avg_purchase_price ?? s.max_purchase_price)),
    pnl_percent: ifPrices(g, amount(s.tile_pnl_pct)),
    image: image(s),
    image_url: s.image_url ?? null,
    image_local: s.image_local ?? null,
    added_at: s.added_at ?? null,
    acq_count: s.acq_count,
    used_count: s.used_count,
    last_purchase: ifPrices(g, s.last_purchase ?? null),
    avg_purchase_price: ifPrices(g, amount(s.avg_purchase_price)),
    max_purchase_price: ifPrices(g, amount(s.max_purchase_price)),
    purchase_total: ifPrices(g, amount(s.purchase_total)),
    purchase_price_estimated: ifPrices(g, s.purchase_price_estimated ?? null),
    instructions: (s.instructions as InstructionRow[]).map(i => ownerInstruction(s.set_number, i)),
    ...guestTile(s, g),
  };
}

export async function guestSets(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/sets'>) {
  const allowed = q.sort && (GUEST_SORTS.has(q.sort) || (g.showPurchasePrices && PRICE_SORTS.has(q.sort)));
  const r = await k.sets.readSets([g.owner], {
    search: q.search,
    theme: q.theme,
    sort: allowed ? q.sort : undefined,
    page: q.page,
    page_size: q.page_size,
  });
  return {
    total: r.total,
    count: r.sets.length,
    currency: await ownerCurrency(k, g),
    themes: r.themes ?? [],
    sets: r.sets.map(s => guestSet(s, g)),
  };
}

/** The counters above the collection, only for what the share shows: a view it leaves out counts 0. */
export async function guestStats(k: SharesContext, g: Guest) {
  const s = await k.inventory.inventoryMetrics([g.owner]);
  const parts = g.views.includes('parts');
  return {
    stats: {
      currency: s.currency,
      total_sets: s.total_sets,
      total_quantity: s.total_quantity,
      total_pieces: s.total_pieces,
      total_instructions: s.total_instructions,
      total_parts: parts ? s.total_parts : 0,
      set_parts: parts ? s.set_parts : 0,
      manual_parts: parts ? s.manual_parts : 0,
      total_minifigs: g.views.includes('minifigs') ? s.total_minifigs : 0,
    },
  };
}

/** One set of the owner's; the list query by its number, so the detail carries the same fields as the tile. */
async function heldSet(k: SharesContext, g: Guest, setNumber: string): Promise<SetRow> {
  const r = await k.sets.readSets([g.owner], { search: setNumber, page: 1, page_size: 60 });
  return r.sets.find(x => x.set_number === setNumber) ?? notFound('set_not_found');
}

/** The owner's own instructions after the catalog's, as his set detail lists them (mergeInstructions). */
export async function guestSetDetail(k: SharesContext, g: Guest, setNumber: string) {
  const s = await heldSet(k, g, setNumber);
  return {
    currency: await ownerCurrency(k, g),
    set: guestSet(s, g),
    instructions: (s.instructions as InstructionRow[]).map(i => {
      const hasFile = fileOf(i) !== null;
      return {
        id: i.id,
        description: i.description ?? null,
        // An upload's stored address names the owner's account folder; the guest gets his route instead.
        url: i.is_manual && hasFile ? guestRoute(s.set_number, i) : i.url,
        has_file: hasFile,
        manual: i.is_manual,
      };
    }),
  };
}

/** The purchases of a shown set as the detail lists them; nothing without purchase prices, and never a
 * note, an account or the time of day. */
export async function guestSetAcquisitions(k: SharesContext, g: Guest, setNumber: string) {
  await heldSet(k, g, setNumber);
  if (!g.showPurchasePrices) return { acquisitions: [] };
  const rows = await k.collection.setAcquisitionsForSet([g.owner], setNumber);
  return {
    acquisitions: rows.map(a => ({
      created_at: a.created_at ? new Date(String(a.created_at)).toISOString().slice(0, 10) : null,
      condition: String(a.condition),
      quantity: Number(a.quantity),
      purchase_price: amount(a.purchase_price),
      currency: text(a.currency),
      price_estimated: !!a.price_estimated,
    })),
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

type Current = Record<string, { avg_price?: unknown; qty_avg_price?: unknown } | null | undefined>;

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
  // The market price per condition only, as the wanted detail reads it.
  const current = Object.fromEntries(
    Object.entries((h.current ?? {}) as Current).map(([c, v]) => [
      c,
      v ? { avg_price: amount(v.avg_price), qty_avg_price: amount(v.qty_avg_price) } : null,
    ]),
  );
  return { set_number: setNumber, current, currency: h.currency, history_new, history_used, by_condition, chart };
}

type PartRow = Awaited<ReturnType<SharesContext['parts']['readParts']>>['parts'][number];

function guestPartRow(p: PartRow) {
  const r = p as PartRow & Record<string, unknown>;
  return {
    part_number: p.part_number,
    part_name: p.part_name,
    color_id: p.color_id,
    color_name: p.color_name,
    color_hex: p.color_hex,
    quantity: p.total_quantity,
    image: p.image_url ?? null,
    bl_part_number: text(r.bl_part_number),
    total_quantity: p.total_quantity,
    is_spare: r.is_spare === true,
    condition: text(r.condition),
    category_name: text(r.category_name),
    image_url: p.image_url ?? null,
    image_local: text(r.image_local),
    in_sets: text(r.in_sets),
  };
}

/** A part or figure as the list shows it, and the owner's sets that hold it; no storage, no owner ids.
 * The header comes from the list read because a loose part belongs to no set. */
export async function guestPart(k: SharesContext, g: Guest, partNumber: string, colorId: number) {
  const list = await guestParts(k, g, { search: partNumber, page: 1, page_size: 60 });
  const p = list.parts.find(x => x.part_number === partNumber && x.color_id === colorId);
  if (!p) notFound();
  const { item, sets } = await k.inventory.usingSets([g.owner], 'parts', {
    part_number: partNumber,
    color_id: colorId,
  });
  return {
    item: {
      number: p.part_number,
      name: p.part_name,
      color_id: p.color_id,
      color_name: p.color_name,
      color_hex: p.color_hex,
      category_name: item?.category_name ?? p.category_name,
      quantity: p.quantity,
      image: p.image,
      total_quantity: p.total_quantity,
      is_spare: item?.is_spare ?? p.is_spare,
      image_url: p.image_url,
      image_local: p.image_local ?? item?.image_local ?? null,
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
      total_quantity: f.total_quantity ?? f.quantity,
      is_spare: false,
      image_url: f.image_url,
      image_local: f.image_local,
    },
    sets: setsOf(sets),
  };
}

type UsingRow = { set_number: string; set_name?: string | null; quantity: number } & Parameters<typeof image>[0];
const setsOf = (rows: UsingRow[]) =>
  rows.map(s => ({
    set_number: s.set_number,
    name: s.set_name ?? null,
    quantity: s.quantity,
    image: image(s),
    set_name: s.set_name ?? null,
    image_url: s.image_url ?? null,
    image_local: s.image_local ?? null,
  }));

export async function guestParts(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/parts'>) {
  const r = await k.parts.readParts([g.owner], {
    search: q.search,
    color: q.color,
    category: q.category,
    spare: q.spare,
    order: q.order,
    exclude_manual: q.exclude_manual,
    with_sets: q.with_sets,
    page: q.page,
    page_size: q.page_size,
  });
  return {
    total: r.total,
    page: r.page_size ? (q.page ?? 1) : 1,
    page_size: r.page_size,
    parts: r.parts.map(guestPartRow),
  };
}

export async function guestPartColors(k: SharesContext, g: Guest) {
  const colors = await k.parts.partColors([g.owner]);
  return {
    colors: colors.map(c => ({
      color_name: c.color_name,
      color_hex: c.color_hex,
      unique_parts: Number(c.unique_parts),
      total_quantity: Number(c.total_quantity),
    })),
  };
}

export async function guestPartCategories(k: SharesContext, g: Guest) {
  const categories = await k.parts.partCategories([g.owner]);
  return {
    categories: categories.map(c => ({
      category_name: c.category_name,
      label: c.label,
      unique_parts: Number(c.unique_parts),
      total_quantity: Number(c.total_quantity),
    })),
  };
}

export async function guestPartStats(k: SharesContext, g: Guest) {
  const s = await k.parts.partStats([g.owner]);
  return {
    stats: {
      unique_parts: Number(s?.unique_parts ?? 0),
      unique_colors: Number(s?.unique_colors ?? 0),
      total_parts: Number(s?.total_parts ?? 0),
      manual_parts: Number(s?.manual_parts ?? 0),
    },
  };
}

type PieceRow = {
  quantity?: unknown;
  condition?: unknown;
  conditions?: unknown;
  image_url?: unknown;
  image_local?: unknown;
  avg_price?: unknown;
  acq_count?: unknown;
  used_count?: unknown;
  purchase_price?: unknown;
  unit_price?: unknown;
  avg_purchase_price?: unknown;
};
const count = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** The fields a manual part and a manual figure share, with purchase figures only where allowed. */
function guestPiece(r: PieceRow, g: Guest) {
  return {
    quantity: Number(r.quantity ?? 0),
    condition: text(r.condition),
    conditions: Array.isArray(r.conditions) ? r.conditions.map(String) : [],
    image_url: text(r.image_url),
    image_local: text(r.image_local),
    avg_price: amount(r.avg_price),
    acq_count: count(r.acq_count),
    used_count: count(r.used_count),
    purchase_price: ifPrices(g, amount(r.purchase_price)),
    unit_price: ifPrices(g, amount(r.unit_price)),
    avg_purchase_price: ifPrices(g, amount(r.avg_purchase_price)),
  };
}

export async function guestManualParts(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/parts/manual'>) {
  const all = await k.parts.readManualParts([g.owner], g.owner, { search: q.search ?? '' });
  const { entries, ...page } = pageFrom(all, q);
  return {
    ...page,
    parts: entries.map(p => {
      const r = p as typeof p & Record<string, unknown>;
      return {
        ...guestPiece(r, g),
        part_number: String(r.part_number),
        bl_part_number: text(r.bl_part_number),
        part_name: text(r.part_name),
        color_id: Number(r.color_id ?? 0),
        color_name: text(r.color_name),
        color_hex: text(r.color_hex),
        category_name: text(r.category_name),
        created_at: ifPrices(g, text(r.created_at)),
      };
    }),
  };
}

type FigRow = Awaited<ReturnType<SharesContext['minifigs']['readMinifigs']>>['figs'][number];

function guestMinifigRow(f: FigRow) {
  const r = f as FigRow & Record<string, unknown>;
  return {
    fig_number: f.fig_number,
    fig_name: f.fig_name,
    quantity: Number(f.total_quantity ?? f.quantity),
    condition: f.condition,
    image: image(f),
    total_quantity: count(f.total_quantity),
    conditions: Array.isArray(r.conditions) ? r.conditions.map(String) : [],
    source: String(r.source ?? 'set'),
    set_number: text(r.set_number),
    in_sets: text(r.in_sets),
    set_added_at: text(r.set_added_at),
    image_url: f.image_url ?? null,
    image_local: f.image_local ?? null,
  };
}

export async function guestMinifigs(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/minifigs'>) {
  const r = await k.minifigs.readMinifigs([g.owner], {
    search: q.search,
    source: q.source || undefined,
    page: q.page,
    page_size: q.page_size,
  });
  return { total: r.total, figs: r.figs.map(guestMinifigRow) };
}

export async function guestMinifigStats(k: SharesContext, g: Guest) {
  const s = await k.minifigs.minifigStats([g.owner]);
  return { stats: { types: s.types, total_quantity: s.total_quantity, manual: s.manual } };
}

export async function guestManualMinifigs(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/minifigs/manual'>) {
  const all = await k.minifigs.readManualMinifigs([g.owner], g.owner, { search: q.search ?? null });
  const { entries, ...page } = pageFrom(all, q);
  return {
    ...page,
    figs: entries.map(f => {
      const r = f as typeof f & Record<string, unknown>;
      return {
        ...guestPiece(r, g),
        fig_number: String(r.fig_number),
        bl_fig_number: text(r.bl_fig_number),
        fig_name: text(r.fig_name),
      };
    }),
  };
}

type WantedRow = Awaited<ReturnType<SharesContext['wanted']['wantedItemsOf']>>[number];
/** `owned` tells whether the owner holds the set: only where the share shows his sets anyway. */
const guestWantedItem = (w: WantedRow, g: Guest) => ({
  set_number: w.set_number,
  name: w.name,
  year: w.year,
  pieces: w.num_parts,
  condition: w.condition,
  market_price: amount(w.market_price),
  image: image(w),
  num_parts: w.num_parts,
  theme_id: w.theme_id ?? null,
  created_at: w.created_at ?? null,
  currency: w.currency,
  image_url: w.image_url ?? null,
  image_local: w.image_local ?? null,
  owned: g.views.includes('sets') && !!w.owned,
  price_comparison_url: w.price_comparison_url ?? null,
});

export async function guestWanted(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/wanted'>) {
  const currency = await ownerCurrency(k, g);
  // The filter reads search, condition and sort; the page fields are pageFrom's.
  const { entries, ...page } = pageFrom(await k.wanted.wantedItemsOf([g.owner], undefined, currency, q), q);
  const rows = entries.map(w => guestWantedItem(w, g));
  return { ...page, currency, items: rows, item: rows };
}

/** A set of the wanted list with its market history and the catalog's facts: its entries (one per wanted
 * condition) as the list shows them. The owner may hold the set as well, so the history drops purchase
 * points as for a held set. The catalog is read from the server's tables only, for this set alone. */
export async function guestWantedDetail(k: SharesContext, g: Guest, setNumber: string) {
  const currency = await ownerCurrency(k, g);
  const rows = await k.wanted.wantedItemsOf([g.owner], undefined, currency, { search: setNumber });
  const items = rows.filter(w => w.set_number === setNumber).map(w => guestWantedItem(w, g));
  if (!items.length) notFound('set_not_found');
  const facts = await k.catalog.catalogFacts([g.owner], setNumber);
  const catalog = facts && {
    theme_name: facts.theme_name,
    num_parts: facts.num_parts,
    minifigs: facts.minifigs,
    bricklink_url: facts.bricklink_url,
    price_comparison_url: facts.price_comparison_url,
  };
  return { ...(await guestHistory(k, g, setNumber)), items, catalog };
}
