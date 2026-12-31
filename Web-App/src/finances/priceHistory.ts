/** THE one implementation for web app and Android API, so that both show the same chart. */

import { setState, resolveBlColorId, resolveBlPartNumber } from './financeCalc';
import { asIds, type Viewer } from '../household';
import { buildChart } from './chartData';
import { marketPriceFrom } from '../catalog';
import { developmentPercent } from './setValue';
import { activePriceService, otherPriceService } from './priceService';
import type { FinancesContext } from './context';
import type { ItemKey } from './readModel';
import { HISTORY_KINDS } from './repository/priceThinning';

/** Only conditions with an acquisition: otherwise a curve would stand without a reference value. Without any
 * acquisition both, since the item is looked at before buying and either condition may be the one bought.
 * @param both the wishlist compares new with used, also for a set that was acquired in one condition */
function statesForHistory(claimed: string[], both = false): string[] {
  return claimed.length && !both ? claimed : ['N', 'U'];
}

export interface PricePoint {
  avg_price: number | null;
  qty_avg_price: number | null;
  min_price: number | null;
  max_price: number | null;
  recorded_at: string;
  is_purchase_price?: boolean;
  /** From the price service in use; false before a switch. Internal, publishedSeries() leaves it out. */
  chosen?: boolean;
}

/** Two series as the clients get them, with the name of the other service where one still holds its prices: both
 * services ask to be named wherever their data appears. */
async function publishedSeries<P extends { chosen?: boolean }>(k: FinancesContext, historyNew: P[], historyUsed: P[]) {
  const service = await activePriceService(k);
  const older = [...historyNew, ...historyUsed].some(p => p.chosen === false);
  const bare = ({ chosen: _, ...point }: P) => point;
  return {
    price_service: service,
    older_price_service: older ? otherPriceService(service) : undefined,
    history_new: historyNew.map(bare),
    history_used: historyUsed.map(bare),
  };
}

/** DISTINCT ON per day: several fetches on the same day would otherwise yield points
 * on top of each other. The most recent of the day is taken. */
async function seriesFor(
  k: FinancesContext,
  setNumber: string,
  currency: string,
  cond: 'N' | 'U',
): Promise<PricePoint[]> {
  return k.priceHistory.dailyPricesForSet(setNumber, currency, cond);
}

/** Market versus purchase price in one condition; pnl_pct is the old text form. */
interface StateComparison {
  market_price: number | null;
  purchase_price: number | null;
  pnl_pct: string | null;
  pnl_percent: number | null;
}

/** @param uid Scope: in the household the set often belongs to a sub-account; with
 *   the bare viewer ID the query would not find it. */
type HistoryPoint = PricePoint;

/** The purchase as the first point, unless the series already starts earlier. */
function withPurchasePoint(target: HistoryPoint[], day: string, purchasePrice: number): void {
  const firstDay = target[0]?.recorded_at;
  if (firstDay && day > firstDay) return;
  target.unshift({
    qty_avg_price: purchasePrice,
    avg_price: purchasePrice,
    min_price: null,
    max_price: null,
    recorded_at: day,
    is_purchase_price: true,
  });
}

/** null = no purchase price captured, 0 = gift; both without a percentage. */
function stateComparisons(
  acqByCond: { condition: string | null; avg_purchase: number | null }[],
  current: { N: Parameters<typeof marketPriceFrom>[0]; U: Parameters<typeof marketPriceFrom>[0] },
): Record<string, StateComparison> {
  const byCondition: Record<string, StateComparison> = {};
  for (const cond of ['N', 'U'] as const) {
    const acq = acqByCond.find(r => (r.condition || 'N') === cond);
    if (!acq) continue; // no purchase price entry → no row
    const market = marketPriceFrom(cond === 'N' ? current.N : current.U);
    const base = acq.avg_purchase;
    const e = developmentPercent(base, market);
    byCondition[cond] = {
      market_price: market,
      purchase_price: base,
      pnl_pct: e == null ? null : e.toFixed(1),
      pnl_percent: e == null ? null : Number(e.toFixed(1)),
    };
  }
  return byCondition;
}

/** @param both see statesForHistory() */
export async function priceHistorySet(
  k: FinancesContext,
  uidChoice: Viewer | number | number[],
  setNumber: string,
  currency: string,
  both = false,
) {
  const uids = asIds(await k.household.scopeFrom(uidChoice));
  const condition = await setState(k, uids, setNumber);

  const [historyNew, historyUsed] = await Promise.all([
    seriesFor(k, setNumber, currency, 'N'),
    seriesFor(k, setNumber, currency, 'U'),
  ]);

  const currentRows = await k.priceHistory.cachePricesForSet(setNumber, currency);
  const now = (c: string) => {
    const r = currentRows.find(row => row.condition === c);
    return r ? { ...r, avg_price: marketPriceFrom(r) } : null;
  };
  const current = { N: now('N'), U: now('U') };

  // Purchase price from the FIRST acquisition; every set row has at least one.
  const set = await k.holdings.firstPurchaseForSet(uids, setNumber, currency);

  const hasCost = set?.purchase_price != null; // 0 counts as captured
  const purchasePrice = Number(set?.purchase_price ?? 0);

  // On the series of ITS condition, otherwise the chart would compare a
  // used purchase with the new price.
  if (hasCost && set?.added_day)
    withPurchasePoint(condition === 'U' ? historyUsed : historyNew, set.added_day, purchasePrice);

  // Against the CURRENT price in the inventory's condition, not against the
  // higher one in each case; without a purchase price against the oldest market price of the same service:
  // the difference between two markets is no gain.
  const own = condition === 'U' ? historyUsed : historyNew;
  const firstMarket = own.find(p => !p.is_purchase_price && p.chosen);
  const firstHistPrice = marketPriceFrom(firstMarket) ?? 0;
  const baselinePrice = hasCost ? purchasePrice : firstHistPrice;
  const baselineHas = hasCost || firstHistPrice > 0;
  const currentPrice = marketPriceFrom(condition === 'U' ? current.U : current.N) ?? 0;
  const pnlPct = baselineHas ? (developmentPercent(baselinePrice, currentPrice)?.toFixed(1) ?? null) : null;

  // Only conditions with an acquisition, otherwise a percentage against nothing would stand there.
  const byCondition = stateComparisons(await k.holdings.purchaseAverageForSet(uids, setNumber, currency), current);

  const chart = buildChart(
    statesForHistory(Object.keys(byCondition), both).map(c => ({
      name: c,
      rows: c === 'U' ? historyUsed : historyNew,
    })),
  );

  return {
    currency,
    ...(await publishedSeries(k, historyNew, historyUsed)),
    condition,
    by_condition: byCondition,
    current,
    pnl_pct: pnlPct,
    pnl_percent: pnlPct == null ? null : Number(pnlPct),
    purchase_price: hasCost ? purchasePrice : null,
    chart,
  };
}

// ── Price history of manual parts and minifigures ───────────────────────────
// The same response shape as for sets; web and app both ask here.

/** Only for conditions with an acquisition, otherwise the percentage would lack its basis. */
async function conditionRows(
  k: FinancesContext,
  kind: 'part' | 'fig',
  keySql: string,
  keyVals: unknown[],
  uid: number | number[],
  currency: string,
  acqKey: ItemKey,
) {
  const uids = asIds(uid);
  // DESC: since the figure history queries both numbers, there can be two rows
  // per condition, and `.find()` should take the newest.
  const cacheRows = await k.priceHistory.cachePricesAfterKey(kind, keySql, keyVals, currency);
  const acqRows = await k.holdings.purchaseAveragesOfItem(acqKey, uids, currency);

  const out: Record<string, StateComparison> = {};
  for (const cond of ['N', 'U'] as const) {
    const acq = acqRows.find(r => (r.condition || 'N') === cond);
    if (!acq) continue; // no purchase price entry → no row
    const market = marketPriceFrom(cacheRows.find(r => r.condition === cond));
    const base = acq.avg_purchase;
    const e = developmentPercent(base, market);
    out[cond] = {
      market_price: market,
      purchase_price: base,
      pnl_pct: e == null ? null : e.toFixed(1),
      pnl_percent: e == null ? null : Number(e.toFixed(1)),
    };
  }
  return out;
}

/** @param keySql/keyVals  Keys for PRICES (under the BrickLink number).
 * @param acqKey  Key of the ACQUISITIONS (the user's number). */
async function manualPriceHistory(
  k: FinancesContext,
  uid: number | number[],
  currency: string,
  kind: 'part' | 'fig',
  keySql: string,
  keyVals: unknown[],
  acqKey: ItemKey,
) {
  const [historyNew, historyUsed, by_condition] = await Promise.all([
    k.priceHistory.manualSeries(kind, keySql, keyVals, currency, 'N'),
    k.priceHistory.manualSeries(kind, keySql, keyVals, currency, 'U'),
    conditionRows(k, kind, keySql, keyVals, uid, currency, acqKey),
  ]);
  // Only conditions with an acquisition are drawn; the raw series stay complete.
  const states = statesForHistory(Object.keys(by_condition));
  return {
    currency,
    ...(await publishedSeries(k, historyNew, historyUsed)),
    by_condition,
    chart: buildChart(states.map(c => ({ name: c, rows: c === 'U' ? historyUsed : historyNew }))),
  };
}

export async function priceHistoryPart(
  k: FinancesContext,
  uidChoice: Viewer | number | number[],
  partNumber: string,
  colorId: number,
  currency: string,
) {
  const uid = await k.household.scopeFrom(uidChoice);
  // Prices are stored under BrickLink number and color, acquisitions under those
  // of the user — the two key spaces must not be mixed.
  const blNumber = await resolveBlPartNumber(k, partNumber, Array.isArray(uid) ? (uid[0] ?? null) : uid);
  const blColor = await resolveBlColorId(k, colorId);
  const numbers = [...new Set([blNumber, partNumber])];
  return manualPriceHistory(k, uid, currency, 'part', 'part_number = ANY($1) AND color_id = $2', [numbers, blColor], {
    kind: 'part',
    number: partNumber,
    color: colorId,
  });
}

// Prices are under the BrickLink number, acquisitions under the own one; both keys count.
export async function priceHistoryMinifig(
  k: FinancesContext,
  uidChoice: Viewer | number | number[],
  figNumber: string,
  currency: string,
) {
  const uid = await k.household.scopeFrom(uidChoice);
  const numbers = await priceNumbersForMinifig(k, uid, figNumber);
  return manualPriceHistory(
    k,
    uid,
    currency,
    'fig',
    'fig_number = ANY($1)',
    [numbers],
    // The acquisitions only carry the user's number.
    { kind: 'fig', number: figNumber },
  );
}

/** The own number and, if stored, the BrickLink number; duplicates are dropped. */
async function priceNumbersForMinifig(
  k: FinancesContext,
  uid: number | number[],
  figNumber: string,
): Promise<string[]> {
  const bl = await k.bricklink.blNumberOf('fig', figNumber, uid);
  return [...new Set([figNumber, ...(bl ? [bl] : [])])];
}

/** Days a price keeps its own row; before that one a week tells the course as well as one a day. */
const DAILY_DAYS = 90;
/** One statement's share of a history, so that a first run over years stays below the statement timeout. */
const STEP_MS = 14 * 86_400_000;

/** One price a week for everything older than DAILY_DAYS. How far a history is thinned is remembered: a run
 * reads only what has aged since, and an aborted one goes on where it stopped. */
async function thinOldPrices(k: FinancesContext): Promise<number> {
  const until = (await k.priceThinning.weekBefore(k.clock.date(), DAILY_DAYS)).getTime();
  let removed = 0;
  for (const kind of HISTORY_KINDS) {
    const key = `price_history_thinned_${kind}`;
    const done = Date.parse((await k.jobState.readState(key)) ?? '');
    let from = Number.isNaN(done) ? ((await k.priceThinning.oldestPrice(kind))?.getTime() ?? until) : done;
    while (from < until) {
      const to = Math.min(from + STEP_MS, until);
      removed += await k.priceThinning.thinPrices(kind, new Date(from), new Date(to));
      await k.jobState.setState(key, new Date(to).toISOString());
      from = to;
    }
  }
  return removed;
}

/** Drops prices beyond PRICE_HISTORY_KEEP_DAYS and thins the older of the rest.
 * @returns number of removed rows */
export async function deleteOldPrices(k: FinancesContext): Promise<number> {
  const days = k.config.priceHistoryDays;
  const aged = days > 0 ? ((await k.priceHistory.deleteOldHistory(String(days))).changes ?? 0) : 0;
  return aged + (await thinOldPrices(k));
}
