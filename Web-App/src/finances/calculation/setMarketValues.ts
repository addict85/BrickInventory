// Market prices per held set and the profit-and-loss row each set shows.
import { valueSet, valueAcquisitionRows, weightedPurchase, developmentPercent } from '../setValue';
import { effectiveCondition } from './condition';
import type { ItemTrace } from './pieceValuation';
import type { HeldSet, SetEntryRow } from '../readModel';
import { toCents, inTenThousandths } from '../../contract/money';
import type * as repo from '../repository/profitLoss';
import { marketPriceFrom } from '../../catalog';
import type { FinancesContext } from '../context';

type PnlSet = HeldSet;

type PriceRow = Awaited<ReturnType<typeof repo.marketPricesNowAndFirst>>[number];

/** Per set: market price now and first known, purchase price, quantity, range and trace. */
export type MarketValues = {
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
export async function setMarketValues(
  k: FinancesContext,
  sets: PnlSet[],
  perSet: Map<string, SetEntryRow[]>,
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
export function pnlSetRow(set: PnlSet, w: MarketValues) {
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
    ...pnlFields(pnlAbs, pnlPct, baselinePnlPct),
  };
}

function pnlFields(pnlAbs: number | null, pnlPct: number | null, baselinePnlPct: number | null) {
  const amount = pnlAbs === null ? null : toCents(inTenThousandths(pnlAbs) ?? 0);
  return {
    pnl_abs: amount === null ? null : amount.toFixed(2),
    pnl_pct: pnlPct?.toFixed(1) ?? null,
    baseline_pnl_pct: baselinePnlPct?.toFixed(1) ?? null,
    // The text fields stay for older clients.
    pnl_amount: amount,
    pnl_percent: pnlPct === null ? null : Number(pnlPct.toFixed(1)),
    baseline_pnl_percent: baselinePnlPct === null ? null : Number(baselinePnlPct.toFixed(1)),
  };
}
