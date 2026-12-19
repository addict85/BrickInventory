import type { Viewer } from '../../household';
import {
  valueSet,
  valueAcquisitionRows,
  weightedPurchase,
  developmentPercent,
  tileValues,
  NO_TILE,
  type TileValue,
} from '../setValue';
import { effectiveCondition } from './condition';
import { traceMinifigs, traceParts, type ItemTrace } from './pieceValuation';
import type { Scope } from './prices';
import { countFlagged } from './queries';
import type { HeldSet, SetEntryRow } from '../readModel';
import { toCents, inTenThousandths, sumFrom } from '../../contract/money';
import type * as repo from '../repository/profitLoss';
import { marketPriceFrom } from '../../catalog';
import type { FinancesContext } from '../context';
import { DEFAULT_CURRENCY } from '../../contract/currencies';

type PnlSet = HeldSet;
type Acquisition = SetEntryRow;
type PriceRow = Awaited<ReturnType<typeof repo.marketPricesNowAndFirst>>[number];
/** Per set: market price now and first known, purchase price, quantity, range and trace. */
type MarketValues = {
  price: Map<string, number>;
  firstPrice: Map<string, number>;
  purchase: Map<string, number>;
  quantity: Map<string, number>;
  range: Map<string, { min: number; max: number }>;
  trace: Map<string, ItemTrace>;
};

/** Falling back to the other condition lives in valueSet() (priceFor). */
function pricesForSet(sn: string, perKey: Map<string, { avg_price?: unknown; qty_avg_price?: unknown }>) {
  const from = new Map<string, number>();
  for (const cond of ['N', 'U']) {
    const v = marketPriceFrom(perKey.get(`${sn}|${cond}`));
    if (v !== null) from.set(`${sn}|${cond}`, v);
  }
  return from;
}

/** The guide's low and high for one unit, weighted like the average over the conditions.
 * Without a range in the guide the average stands for both, so the range always holds it. */
function rangeOf(sn: string, byCondition: { condition: 'N' | 'U'; quantity: number }[], now: Map<string, PriceRow>) {
  let min = 0,
    max = 0,
    qty = 0;
  for (const bc of byCondition) {
    const own = now.get(`${sn}|${bc.condition}`);
    const row = marketPriceFrom(own) !== null ? own : now.get(`${sn}|${bc.condition === 'N' ? 'U' : 'N'}`);
    const avg = marketPriceFrom(row);
    if (!row || avg === null) continue;
    min += Math.min(Number(row.min_price) > 0 ? Number(row.min_price) : avg, avg) * bc.quantity;
    max += Math.max(Number(row.max_price) > 0 ? Number(row.max_price) : avg, avg) * bc.quantity;
    qty += bc.quantity;
  }
  return qty ? { min: min / qty, max: max / qty } : { min: 0, max: 0 };
}

/** The oldest price row a set's value was read from. */
function pricedAt(sn: string, now: Map<string, PriceRow>): Date | null {
  const at = ['N', 'U']
    .map(c => now.get(`${sn}|${c}`))
    .filter(r => r && marketPriceFrom(r) !== null && r.fetched_at)
    .map(r => new Date(r!.fetched_at!));
  return at.length ? new Date(Math.min(...at.map(d => d.getTime()))) : null;
}

/** Per acquisition with the price of ITS condition, condensed only afterwards — the same
 * calculation as in the finances tab. Unrounded; rounding happens in the response. */
async function setMarketValues(
  k: FinancesContext,
  sets: PnlSet[],
  perSet: Map<string, Acquisition[]>,
  currency: string,
): Promise<MarketValues> {
  const w: MarketValues = {
    price: new Map(),
    firstPrice: new Map(),
    purchase: new Map(),
    quantity: new Map(),
    range: new Map(),
    trace: new Map(),
  };
  const numbers = sets.map(s => s.set_number);
  if (!numbers.length) return w;
  const both = await k.profitLoss.marketPricesNowAndFirst(numbers, currency);
  const current = both.filter(r => r.source === 'now'),
    history = both.filter(r => r.source === 'first');
  const now = new Map(current.map(r => [`${r.set_number}|${r.condition}`, r]));
  const first = new Map(history.map(r => [`${r.set_number}|${r.condition}`, r]));
  for (const set of sets) {
    const acqs = perSet.get(set.set_number) || [];
    const condition = effectiveCondition(set),
      prices = pricesForSet(set.set_number, now);
    const cur = valueSet(set.set_number, acqs, prices, condition, set.quantity || 1);
    const hist = valueSet(set.set_number, acqs, pricesForSet(set.set_number, first), condition, set.quantity || 1);
    if (cur.unit_z) w.price.set(set.set_number, cur.unit_z / 10000);
    if (hist.unit_z) w.firstPrice.set(set.set_number, hist.unit_z / 10000);
    const purchase = weightedPurchase(valueAcquisitionRows(set.set_number, acqs, prices));
    if (purchase != null) w.purchase.set(set.set_number, purchase);
    w.quantity.set(set.set_number, cur.quantity);
    w.range.set(set.set_number, rangeOf(set.set_number, cur.by_condition, now));
    w.trace.set(set.set_number, {
      split: cur.by_condition.map(b => ({ condition: b.condition, quantity: b.quantity })),
      history: { kind: 'set', number: set.set_number, color: 0, estimated: false },
      pricedAt: pricedAt(set.set_number, now),
    });
  }
  return w;
}

/** ONE cost path. If the purchase price is missing, it is unknown (null), not 0 — otherwise
 * a set without a price would appear as pure profit. Without a purchase price the first
 * known price is the basis. */
function pnlSetRow(set: PnlSet, w: MarketValues) {
  const sn = set.set_number;
  const currentPrice = w.price.get(sn) || 0;
  const purchase = w.purchase.get(sn);
  const hasCost = purchase != null,
    purchasePrice = purchase ?? 0;
  const qty = w.quantity.get(sn) || set.quantity || 1;
  const pnlAbs = hasCost ? (currentPrice - purchasePrice) * qty : null;
  const pnlPct = hasCost ? developmentPercent(purchasePrice, currentPrice) : null;
  const baselinePrice = hasCost ? purchasePrice : (w.firstPrice.get(sn) ?? null);
  const baselinePnlPct = hasCost || w.firstPrice.has(sn) ? developmentPercent(baselinePrice, currentPrice) : null;
  return {
    set_number: sn,
    name: set.name,
    year: set.year,
    image_local: set.image_local,
    image_url: set.image_url,
    quantity: qty,
    current_price: currentPrice,
    purchase_price: hasCost ? purchasePrice : null,
    condition: effectiveCondition(set),
    baseline_price: baselinePrice,
    added_at: set.added_at,
    pnl_abs: pnlAbs === null ? null : toCents(inTenThousandths(pnlAbs) ?? 0).toFixed(2),
    pnl_pct: pnlPct?.toFixed(1) ?? null,
    baseline_pnl_pct: baselinePnlPct?.toFixed(1) ?? null,
    // The text fields stay for older clients.
    pnl_amount: pnlAbs === null ? null : toCents(inTenThousandths(pnlAbs) ?? 0),
    pnl_percent: pnlPct === null ? null : Number(pnlPct.toFixed(1)),
    baseline_pnl_percent: baselinePnlPct === null ? null : Number(baselinePnlPct.toFixed(1)),
  };
}

/** Part or figure: the same row, only with purchase and market price. */
function itemRow(p: { quantity?: number | null; avg_price?: unknown; purchase_price?: unknown }) {
  const qty = p.quantity || 1;
  const currentPrice = parseFloat(String(p.avg_price || 0));
  const hasCost = p.purchase_price != null;
  const purchasePrice = parseFloat(String(p.purchase_price || 0));
  const pnlPct = hasCost ? developmentPercent(purchasePrice, currentPrice) : null;
  return {
    purchase_price: hasCost ? purchasePrice : null,
    current_price: currentPrice,
    quantity: qty,
    pnl_pct: pnlPct?.toFixed(1) ?? null,
  };
}

/** Summed in ten-thousandths, rounded to cents only at the end. */
const purchaseTotal = (rs: Array<{ purchase_price: number | null; quantity: number }>) =>
  sumFrom(rs.map(r => ({ price: r.purchase_price || 0, quantity: r.quantity || 1 })));

/** One holding as the cards and the curve count it: unit prices, quantity, range and trace. */
export interface Position {
  kind: 'set' | 'part' | 'fig';
  quantity: number;
  purchase_price: number | null;
  current_price: number;
  min_price: number;
  max_price: number;
  trace: ItemTrace;
}

/** Part or figure as a position; the guide has no range there, so the average stands for both. */
function itemPosition(kind: 'part' | 'fig', r: ReturnType<typeof itemRow>, trace: ItemTrace | undefined): Position {
  return {
    kind,
    quantity: r.quantity,
    purchase_price: r.purchase_price,
    current_price: r.current_price,
    min_price: r.current_price,
    max_price: r.current_price,
    trace: trace ?? { split: [{ condition: 'N', quantity: r.quantity }], history: null, pricedAt: null },
  };
}

/** Estimated purchase prices count in the sums but were not paid; the cards name how many. */
const estimatedIn = (rows: Array<{ price_estimated?: boolean | null; purchase_price?: unknown }>) =>
  rows.filter(a => a.price_estimated && a.purchase_price != null).length;

/** The set rows of /pnl, for all sets in scope or only `only`: the gallery asks for one page. */
async function setRows(k: FinancesContext, uids: number[], currency: string, only?: string[]) {
  const sets = await k.holdings.setsWithEntries(uids, only);
  // From the acquisitions, so that gallery, detail and finances show the same numbers.
  const acqRows = sets.length ? await k.holdings.loadSetEntries(uids, currency, only) : [];
  const perSet = new Map<string, Acquisition[]>();
  for (const a of acqRows) {
    const l = perSet.get(a.set_number);
    if (l) l.push(a);
    else perSet.set(a.set_number, [a]);
  }
  const values = await setMarketValues(k, sets, perSet, currency);
  return { acqRows, values, setResults: sets.map(s => pnlSetRow(s, values)) };
}

/** The tile numbers of some sets (gallery page), from the same rows as /pnl. */
export async function setTiles(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope, setNumbers: string[]) {
  if (!setNumbers.length) return new Map<string, TileValue>();
  const uids = await k.household.scopeFrom(idsChoice);
  const currency = await k.settings.userValue(viewerId, 'currency', DEFAULT_CURRENCY);
  return tileValues((await setRows(k, uids, currency, setNumbers)).setResults);
}

/** ONE calculation for /pnl and /finance/overview: rows for the response and the positions
 * behind the cards, chart and price range — computed once, so they cannot disagree. */
export async function profitLossSnapshot(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope) {
  // Two quantities: viewerId — whose SETTINGS apply; ids — WHOSE DATA
  // is calculated. With the filter "sub-accounts" viewerId is missing from ids.
  const uids = await k.household.scopeFrom(idsChoice);
  const read = await k.settings.userValues(viewerId, { currency: DEFAULT_CURRENCY }, ['price_cache_ttl']);
  const currency = read.user.currency,
    ttl = read.global.price_cache_ttl;
  const { acqRows, values, setResults } = await setRows(k, uids, currency);
  const tile = tileValues(setResults);
  // One after the other: both may report missing prices behind a savepoint of the same transaction.
  const partsTrace = await traceParts(k, viewerId, uids, { currency, ttl });
  const figsTrace = await traceMinifigs(k, viewerId, uids, { currency, ttl });
  const partsVal = partsTrace.response,
    figsVal = figsTrace.response;
  const partsResults = partsVal.parts.map(itemRow),
    figsResults = figsVal.figs.map(itemRow);

  const positions: Position[] = [
    ...setResults.map(r => ({
      kind: 'set' as const,
      quantity: r.quantity,
      purchase_price: r.purchase_price,
      current_price: r.current_price,
      min_price: values.range.get(r.set_number)?.min ?? 0,
      max_price: values.range.get(r.set_number)?.max ?? 0,
      trace: values.trace.get(r.set_number)!,
    })),
    ...partsResults.map((r, i) => itemPosition('part', r, partsTrace.traces[i])),
    ...figsResults.map((r, i) => itemPosition('fig', r, figsTrace.traces[i])),
  ];
  const manualAcquisitions = [...partsVal.parts, ...figsVal.figs].flatMap(
    (row: { acquisitions?: Array<{ price_estimated?: boolean; purchase_price?: unknown }> }) => row.acquisitions || [],
  );

  const allRows = [...setResults, ...partsResults, ...figsResults];
  const totalPurchase = toCents(
    [setResults, partsResults, figsResults].reduce((sum, rs) => sum + (inTenThousandths(purchaseTotal(rs)) ?? 0), 0),
  );
  const totalCurrent = sumFrom(allRows.map(r => ({ price: r.current_price || 0, quantity: r.quantity || 1 })));
  const comparable = comparableSums(allRows);
  const totalPnlPct = totalPnlPercent(allRows);
  const totals = {
    purchase: totalPurchase.toFixed(2),
    current: totalCurrent.toFixed(2),
    pnl_pct: totalPnlPct,
    pnl_percent: totalPnlPct === null ? null : Number(totalPnlPct),
    foreign_currency_purchases:
      countFlagged(acqRows, 'purchase_price_foreign') +
      (partsVal.foreign_currency_purchases ?? 0) +
      (figsVal.foreign_currency_purchases ?? 0),
    converted_purchase_prices:
      countFlagged(acqRows, 'purchase_price_converted') +
      (partsVal.converted_purchase_prices ?? 0) +
      (figsVal.converted_purchase_prices ?? 0),
    // From the same items as pnl_pct: calculated from all of them, every item
    // without a market price would count as a loss.
    pnl_purchase: comparable.purchase.toFixed(2),
    pnl_current: comparable.market.toFixed(2),
    // Sets + manual parts + minifigures.
    grand_total: totalCurrent.toFixed(2),
    sets_purchase: purchaseTotal(setResults).toFixed(2),
    parts_purchase: purchaseTotal(partsResults).toFixed(2),
    figs_purchase: purchaseTotal(figsResults).toFixed(2),
    ...baseMetrics(allRows),
  };
  return {
    currency,
    sets: setResults.map(r => ({ ...r, ...(tile.get(r.set_number) ?? NO_TILE) })),
    totals,
    positions,
    sections: {
      sets: { purchase: totals.sets_purchase, value: sectionValue(setResults) },
      parts: { purchase: totals.parts_purchase, value: sectionValue(partsResults) },
      figs: { purchase: totals.figs_purchase, value: sectionValue(figsResults) },
    },
    estimatedPurchasePrices: estimatedIn(acqRows) + estimatedIn(manualAcquisitions),
  };
}

const sectionValue = (rs: Array<{ current_price: number; quantity: number }>) =>
  sumFrom(rs.map(r => ({ price: r.current_price || 0, quantity: r.quantity || 1 }))).toFixed(2);

export async function gainAndLoss(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope) {
  const { currency, sets, totals } = await profitLossSnapshot(k, viewerId, idsChoice);
  return { currency, sets, totals };
}

/** Only over items with purchase price AND market price: a missing market price is
 * not a value of 0; counted along it would yield −100 %. A gift (purchase price 0) counts.
 * @returns null if the cost basis of these items is 0 */
function totalPnlPercent(rows: ProfitLossRow[]): string | null {
  const { purchase, market } = comparableSums(rows);
  return purchase > 0 ? (((market - purchase) / purchase) * 100).toFixed(1) : null;
}

type ProfitLossRow = { purchase_price: number | null; current_price: number; quantity: number };

/** In ten-thousandths and rounded to cents, the same rule as the overview's cards: /pnl and
 * /finance/overview then show the same cost basis and market value to the cent. */
function comparableSums(rows: ProfitLossRow[]): { purchase: number; market: number } {
  let purchase = 0,
    market = 0;
  for (const row of rows) {
    const m = row.current_price || 0,
      n = row.quantity || 1;
    if (row.purchase_price != null && row.purchase_price >= 0 && m > 0) {
      purchase += (inTenThousandths(row.purchase_price) ?? 0) * n;
      market += (inTenThousandths(m) ?? 0) * n;
    }
  }
  return { purchase: toCents(purchase), market: toCents(market) };
}

/** Cost basis, market value and P/L of the finance cards over the same items, plus what is missing.
 * That way cost basis + P/L = market value always holds, and the card names the omitted items. */
function baseMetrics(rows: ProfitLossRow[]) {
  const { purchase, market } = comparableSums(rows);
  let withoutMarket = 0,
    withoutMarketPurchase = 0,
    withoutPurchase = 0,
    withoutPurchaseMarket = 0;
  for (const row of rows) {
    const n = row.quantity || 1;
    if (!(row.current_price > 0)) {
      withoutMarket++;
      withoutMarketPurchase += (row.purchase_price || 0) * n;
    } else if (row.purchase_price == null) {
      withoutPurchase++;
      withoutPurchaseMarket += row.current_price * n;
    }
  }
  return {
    positions: rows.length,
    positions_valued: rows.length - withoutMarket - withoutPurchase,
    positions_without_market_price: withoutMarket,
    positions_without_purchase_price: withoutPurchase,
    baseline_cost: purchase.toFixed(2),
    baseline_market_value: market.toFixed(2),
    baseline_pnl_amount: toCents((inTenThousandths(market) ?? 0) - (inTenThousandths(purchase) ?? 0)).toFixed(2),
    cost_without_market_price: withoutMarketPurchase.toFixed(2),
    market_value_without_purchase_price: withoutPurchaseMarket.toFixed(2),
  };
}
