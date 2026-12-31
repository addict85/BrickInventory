import { marketMinusPurchase } from '../../contract/money';
import type { Query } from '../../contract';
import { buildChart } from '../../finances';
import { notFound } from '../../infra/errorTexts';
import { safeDataPath } from '../../infra/dataPath';
import type { SharesContext } from '../context';
import type { Guest } from '../guest';
import { GUEST_SORTS, PRICE_SORTS, amount, ifPrices, image, ownerCurrency, text } from './viewsValues';
export {
  guestManualMinifigs,
  guestManualParts,
  guestMinifig,
  guestMinifigStats,
  guestMinifigs,
  guestPart,
  guestPartCategories,
  guestPartColors,
  guestPartStats,
  guestParts,
} from './viewsPieces';
export { ownerCurrency } from './viewsValues';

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
  const set = guestSet(s, g);
  return {
    currency: await ownerCurrency(k, g),
    set,
    // Null without purchase prices: guestSet() already leaves the average purchase price out.
    pnl_amount: marketMinusPurchase(set.market_price, set.avg_purchase_price),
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

/** The history of a set the share shows (held or wanted); the caller has checked that it does. */
export async function guestHistory(k: SharesContext, g: Guest, setNumber: string, both = false) {
  const h = await k.finances.priceHistorySet([g.owner], setNumber, await ownerCurrency(k, g), both);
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
  const now = (v: { avg_price: number | null; qty_avg_price: number | null } | null) =>
    v ? { avg_price: v.avg_price, qty_avg_price: v.qty_avg_price } : null;
  const current = { N: now(h.current.N), U: now(h.current.U) };
  return {
    set_number: setNumber,
    price_service: h.price_service,
    older_price_service: h.older_price_service,
    current,
    currency: h.currency,
    history_new,
    history_used,
    by_condition,
    chart,
  };
}
