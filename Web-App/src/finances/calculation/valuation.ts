/** What the inventory is worth today; stands on the price layer (prices.ts) and
 * carries the profit calculation, not the other way round. Only the price cache is read:
 * missing prices are fetched by the job "preise_nachladen", not by the request. */

import { logAndContinue } from '../../infra/error';
import type * as repo from '../readModel';
import { asIds, type Viewer } from '../../household';
import { marketPriceFrom } from '../../catalog';
import { preloadImageLocals, resolveImageLocal, proxyImageUrl } from '../../images';
import { valueSet, valueAcquisitionRows, weightedPurchase, pnlPct as calcPnlPct, pnlPercent } from '../setValue';
import { withVersion } from '../../contract/setNumber';
import { DEFAULT_PRICE_CONDITION, setPriceFromCachedRows, type Scope, type PriceData } from './prices';
import { countFlagged } from './queries';
import { NO_COLOR, conditionOf } from '../../contract/input';
import { toCents, inTenThousandths, rowValue } from '../../contract/money';
import type { Payload } from '../../jobQueue';
import { PRICE_ITEM_AT_MOST, rememberPricesBefore } from '../priceItems';
import { guestReading } from '../../infra/accountContext';
import { asLanguage, errorText } from '../../infra/errorTexts';
import { priceSourceAccess } from '../priceService';
import type { FinancesContext } from '../context';
import { DEFAULT_CURRENCY } from '../../contract/currencies';

export type ConditionState = 'N' | 'U';
export type Item = Payload<'price_refresh'>['items'][number];
export type MinifigPrice = PriceData & { estimated_from_parts?: true; coverage?: number | null };

/** @returns Map key → acquisition rows; key is `user_id|part_number|color_id` or `user_id|fig_number` */
export async function loadManualAcquisitions(k: FinancesContext, uid: Scope, kind: 'part' | 'fig', currency: string) {
  // A main account values the whole household; the currency is forced to be
  // the same when linking, otherwise this would sum two currencies.
  const rows = await k.holdings.manualEntries(kind, asIds(uid), currency);
  const out = new Map<string, repo.ManualEntry[]>();
  for (const r of rows) {
    const key =
      kind === 'part' ? `${r.user_id}|${r.part_number}|${r.color_id ?? NO_COLOR}` : `${r.user_id}|${r.fig_number}`;
    const list = out.get(key);
    if (list) list.push(r);
    else out.set(key, [r]);
  }
  return out;
}

export function foreignPurchasePrices(perEntry: Map<string, Array<{ purchase_price_foreign?: boolean }>>): number {
  let n = 0;
  for (const rows of perEntry.values()) n += rows.filter(row => row.purchase_price_foreign).length;
  return n;
}

/** The valuation reports everything that is missing; the job per account and currency picks it up. */
export async function rememberPricesForAccountBefore(
  k: FinancesContext,
  viewerId: number,
  currency: string,
  item: Item[],
): Promise<number> {
  if (!item.length) return 0;
  if (guestReading()) return item.length;
  const report = (t: FinancesContext) =>
    rememberPricesBefore(t, { user_id: viewerId, currency, items: item.slice(0, PRICE_ITEM_AT_MOST) });
  // Inside the request's read transaction behind a savepoint: a failed report must not spoil the reads.
  await (k.db.inTransaction() ? k.transact(report) : report(k)).catch(logAndContinue('valuation:queue-prices'));
  return item.length;
}

type ValuedSet = repo.ValuedSet;
type SetEntry = repo.SetEntryRow;
/** What every row needs: the viewer's settings and the preloaded tables. */
type ValuationState = {
  ttl: number;
  now: number;
  pre: Parameters<typeof setPriceFromCachedRows>[4];
  missing: Item[];
  withoutAccess: string | null;
};

/** One row of the valuation: per purchase price the price of ITS condition, condensed
 * in valueSet(), so that the valuation rule stays in ONE place. */
function assessSet(set: ValuedSet, acqs: SetEntry[], l: ValuationState) {
  // Without an acquisition the set counts as new (effectiveCondition without counters).
  const fallbackCond: ConditionState = 'N';
  const needed: ConditionState[] = acqs.length ? [...new Set(acqs.map(a => conditionOf(a.condition)))] : [fallbackCond];
  const due = new Set<ConditionState>();
  const prices = new Map<ConditionState, PriceData>(
    needed.map(c => [
      c,
      setPriceFromCachedRows(set.set_number, c, l.ttl, l.now, l.pre, (_row, stale) => stale && due.add(c)),
    ]),
  );
  const priceMap = marketPrices(set.set_number, prices, due, l);
  const valued = valueSet(set.set_number, acqs, priceMap, fallbackCond, set.quantity || 1);
  const rows = valueAcquisitionRows(set.set_number, acqs, priceMap);
  // Without an acquisition no purchase price, not 0: a 0 would look like a gift.
  const purchase = weightedPurchase(rows);
  // Min/max must match the same quantity split as the average.
  const qty = valued.quantity || 1;
  const weighted = (key: 'min_price' | 'max_price' | 'qty_avg_price') =>
    valued.by_condition
      .map(bc => (prices.get(bc.condition as ConditionState)?.[key] ?? 0) * bc.quantity)
      .reduce((a, b) => a + b, 0) / qty;
  const onePrice = needed.map(c => prices.get(c)).find(p => p && !p.pending);
  const unitAvg = valued.unit_price ?? 0;
  const conditions = valued.by_condition.map(bc => bc.condition);
  return {
    user_id: set.user_id,
    set_number: set.set_number,
    name: set.name,
    year: set.year,
    image_local: resolveImageLocal(set.image_local),
    image_url: proxyImageUrl(set.image_url),
    added_at: set.added_at,
    quantity: qty,
    // Only for callers that expect a single value.
    condition: conditions.includes('U') ? 'U' : 'N',
    conditions,
    mixed: conditions.length > 1,
    purchase_price: purchase,
    purchase_total: rowValue(purchase, qty),
    min_price: weighted('min_price'),
    avg_price: unitAvg,
    max_price: weighted('max_price'),
    qty_avg_price: weighted('qty_avg_price'),
    // From the unrounded unit price: 120.3333 × 2 is 240.67, not 240.66.
    total_avg: toCents((valued.unit_z ?? 0) * qty).toFixed(2),
    value_total: toCents((valued.unit_z ?? 0) * qty),
    total_qty_avg: toCents((inTenThousandths(weighted('qty_avg_price')) ?? 0) * qty).toFixed(2),
    pnl_pct: calcPnlPct(purchase, unitAvg),
    pnl_percent: pnlPercent(purchase, unitAvg),
    acquisitions: rows,
    from_cache: true,
    is_fallback: onePrice?.is_fallback === true,
    ...priceState(needed, prices, valued.unit_price == null, l.withoutAccess),
  };
}

/** Market prices by `set|condition`; a pending or stale price goes on the list to fetch. */
function marketPrices(
  setNumber: string,
  prices: Map<ConditionState, PriceData>,
  due: Set<ConditionState>,
  l: ValuationState,
): Map<string, number> {
  const priceMap = new Map<string, number>();
  for (const [cond, p] of prices) {
    const market = marketPriceFrom(p);
    if (market !== null) priceMap.set(`${setNumber}|${cond}`, market);
    if (p.pending || due.has(cond)) l.missing.push({ kind: 'set', number: setNumber, condition: cond });
  }
  return priceMap;
}

function priceState(
  needed: ConditionState[],
  prices: Map<ConditionState, PriceData>,
  unpriced: boolean,
  withoutAccess: ValuationState['withoutAccess'],
) {
  const onePrice = needed.map(c => prices.get(c)).find(p => p && !p.pending);
  const pending = needed.some(c => prices.get(c)?.pending === true);
  return {
    // A pending price is not a price yet; a check mark would mean "loaded".
    no_price: (!!onePrice || pending) && unpriced,
    bl_unknown: needed.some(c => prices.get(c)?.bl_unknown === true),
    price_pending: pending,
    ...(pending && withoutAccess && unpriced ? { error: withoutAccess, error_code: 'no_bricklink_access' } : {}),
  };
}

/** Sums from the row values, rounded only at the end. */
function valuationSums(
  rows: Array<{ quantity: number; min_price: number; max_price: number; qty_avg_price: number; total_avg: string }>,
) {
  let zMin = 0,
    zMax = 0,
    zQtyAvg = 0,
    zAvg = 0;
  for (const r of rows) {
    const q = r.quantity || 1;
    zMin += (inTenThousandths(r.min_price) ?? 0) * q;
    zMax += (inTenThousandths(r.max_price) ?? 0) * q;
    zQtyAvg += (inTenThousandths(r.qty_avg_price) ?? 0) * q;
    zAvg += inTenThousandths(r.total_avg) ?? 0;
  }
  return {
    min: toCents(zMin).toFixed(2),
    avg: toCents(zAvg).toFixed(2),
    max: toCents(zMax).toFixed(2),
    qty_avg: toCents(zQtyAvg).toFixed(2),
  };
}

/** One implementation for session route and token API. */
export async function valueSets(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope) {
  // viewerId determines the settings, ids the calculated data: with the
  // filter "sub-accounts" the asking account is missing from ids.
  const uids = await k.household.scopeFrom(idsChoice);
  const read = await k.settings.userValues(
    viewerId,
    { currency: DEFAULT_CURRENCY, price_guide_type: 'sold', language: '' },
    ['price_cache_ttl', 'price_service'],
  );
  const { currency, price_guide_type: guideType, language } = read.user;
  const ttl = read.global.price_cache_ttl;
  const header = {
    currency,
    condition: DEFAULT_PRICE_CONDITION,
    guide_type: guideType,
    // ttl_hours stays text for older clients.
    ttl_hours: String(ttl),
    cache_ttl_hours: ttl,
  };
  const sets = await k.holdings.setsToValuation(uids);
  if (!sets.length)
    return {
      ...header,
      foreign_currency_purchases: 0,
      converted_purchase_prices: 0,
      sets: [],
      prices_pending: 0,
      totals: { min: '0.00', avg: '0.00', max: '0.00', qty_avg: '0.00' },
    };

  // One query each for catalog, price cache and acquisitions instead of one per set.
  const setNumbers = sets.map(s => s.set_number);
  const [catRows, cacheRows, acqRows] = await Promise.all([
    // catalog_cache lists numbers with the version suffix, price_cache under the caller's spelling.
    k.valuation.catalogFeatures(setNumbers.map(withVersion)),
    k.priceCache.setPricesLatest(setNumbers, currency),
    k.holdings.loadSetEntries(uids, currency),
  ]);
  // Without access to the price service the job can fetch nothing: that is then shown on the row.
  const { source, access } = await priceSourceAccess(k, read.global.price_service);
  const withoutAccess = access
    ? null
    : errorText('no_bricklink_access', asLanguage(language || (await k.settings.accountLanguage(viewerId))));
  const situation: ValuationState = {
    ttl,
    now: k.clock.now(),
    missing: [],
    withoutAccess,
    pre: {
      withoutPrice: new Set(catRows.filter(r => source.knownWithoutPrice(r, k.clock.now())).map(r => r.set_number)),
      cache: new Map(cacheRows.map(r => [`${r.set_number}|${r.condition}`, r])),
    },
  };
  // Per account and set: in the household every row is the inventory of ONE account.
  const perAccountAndSet = new Map<string, SetEntry[]>();
  for (const a of acqRows) {
    const k = `${a.user_id}|${a.set_number}`,
      l = perAccountAndSet.get(k);
    if (l) l.push(a);
    else perAccountAndSet.set(k, [a]);
  }
  await preloadImageLocals(sets.map(s => s.image_local));
  const results = await k.household.attachOwners(
    uids,
    sets.map(set => assessSet(set, perAccountAndSet.get(`${set.user_id}|${set.set_number}`) || [], situation)),
  );
  return {
    ...header,
    // Foreign purchase prices are missing from the sums (no rates); the number says how many there are.
    foreign_currency_purchases: countFlagged(acqRows, 'purchase_price_foreign'),
    converted_purchase_prices: countFlagged(acqRows, 'purchase_price_converted'),
    sets: results,
    totals: valuationSums(results),
    prices_pending: await rememberPricesForAccountBefore(k, viewerId, currency, situation.missing),
  };
}
