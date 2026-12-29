/** Value of minifigures and parts: per condition, from the price cache or the parts of a figure.
 * Apart from the sets because pieces have their own sources (manual acquisitions, estimates). */
import type * as repo from '../readModel';
import type { CachedPriceRow } from '../repository/priceCache';
import { asIds, type Viewer } from '../../household';
import { hasPrice, marketPriceFrom } from '../../catalog';
import { valueSet, valueAcquisitionRows, weightedPurchase, pnlPct as calcPnlPct, pnlPercent } from '../setValue';
import { priceFromCachedRows, partKey, type RowSeen, type Scope, type PriceData } from './prices';
import { blColorResolver, loadBlNumbersBefore } from './blLookup';
import { preloadPartPrices, preloadMinifigPrices } from './piecePrices';
import { countFlagged } from './queries';
import { NO_COLOR, conditionOf } from '../../contract/input';
import { toCents, inTenThousandths, rowValue } from '../../contract/money';
import type { FinancesContext } from '../context';
import {
  type ConditionState,
  type Item,
  type MinifigPrice,
  foreignPurchasePrices,
  loadManualAcquisitions,
  rememberPricesForAccountBefore,
} from './valuation';
import { DEFAULT_CURRENCY } from '../../contract/currencies';

function conditionsOf(acqs: { condition?: string | null }[]): ConditionState[] {
  if (!acqs?.length) return ['N'];
  const set = new Set(acqs.map(a => conditionOf(a.condition)));
  return (['N', 'U'] as const).filter(c => set.has(c));
}

/** One price per occurring condition; the first one with a value carries the row's additional details. */
function pricesPerState<P extends PriceData>(key: string, conds: ConditionState[], priceOf: (c: ConditionState) => P) {
  const priceMap = new Map<string, number>();
  let priceData: P | null = null;
  for (const cond of conds) {
    const pd = priceOf(cond);
    const v = marketPriceFrom(pd);
    if (v !== null) priceMap.set(`${key}|${cond}`, v);
    if (!priceData || (!hasPrice(priceData) && v !== null)) priceData = pd;
  }
  return { priceMap, priceData };
}

function valueManual(key: string, acqs: repo.ManualEntry[], priceMap: Map<string, number>, quantity: number) {
  // 'N': the fallback only applies without acquisitions, and there "new" applies.
  const valued = valueSet(key, acqs, priceMap, 'N', quantity);
  const rows = valueAcquisitionRows(key, acqs, priceMap);
  const unitVal = valued.unit_price ?? 0;
  const totalQty = acqs.length ? valued.quantity : quantity;
  // A purchase price only counts in the account currency; a foreign currency or "unknown"
  // as 0 would drive the P&L to tens of thousands of percent.
  const acqPurchase = acqs.length ? weightedPurchase(rows) : null;
  const hasCost = acqPurchase != null;
  const purchasePrice = acqPurchase ?? 0;
  const value_z = (valued.unit_z ?? 0) * totalQty;
  return {
    split: valued.by_condition.map(b => ({ condition: b.condition, quantity: b.quantity })),
    condition: valued.by_condition.some(b => b.condition === 'U') ? 'U' : 'N',
    conditions: valued.by_condition.map(b => b.condition),
    acquisitions: rows,
    purchase_price: hasCost ? purchasePrice : null,
    purchase_total: hasCost ? rowValue(purchasePrice, totalQty) : null,
    pnl_pct: hasCost ? calcPnlPct(purchasePrice, unitVal) : null,
    pnl_percent: hasCost ? pnlPercent(purchasePrice, unitVal) : null,
    avg_price: unitVal,
    qty_avg_price: unitVal,
    value_total: toCents(value_z),
    total_value: (value_z / 10000).toFixed(4),
    display_value: toCents(value_z).toFixed(2),
  };
}

/** Sum of the row values, rounded only at the end; as a number and (deprecated) as text. */
function total(rows: Array<{ total_value: string }>) {
  const total = rows.reduce((s, r) => s + (inTenThousandths(r.total_value) ?? 0), 0);
  return { value_total: toCents(total), total_value: toCents(total).toFixed(2) };
}

/** What the profit calculation needs beyond the response row: the quantity per condition,
 * where the item's price history lies, and how old the price is. One entry per row, same order. */
export interface ItemTrace {
  split: { condition: 'N' | 'U'; quantity: number }[];
  history: { kind: 'set' | 'part' | 'fig'; number: string; color: number; estimated: boolean } | null;
  pricedAt: Date | null;
}

/** Remembers the oldest cache row a value was read from and whether a refetch is due. */
function rowTracker() {
  let oldest: Date | null = null,
    due = false;
  const seen: RowSeen = (row, stale) => {
    const at = row.fetched_at ? new Date(row.fetched_at) : null;
    if (at && (!oldest || at < oldest)) oldest = at;
    due ||= stale;
  };
  return {
    seen,
    take: () => {
      const r = { oldest, due };
      oldest = null;
      due = false;
      return r;
    },
  };
}

const isStale = (at: Date | null, ttl: number, now: number) => !at || now - new Date(at).getTime() >= ttl * 3600000;

type FigSources = {
  stock: Map<string, CachedPriceRow>;
  estimates: Awaited<ReturnType<FinancesContext['marketPrices']['estimatedMinifigsPrices']>>;
  ttl: number;
  now: number;
  seen: RowSeen;
  isMissing: Item[];
};

/** The number a real price of the figure stands under: BrickLink's, or its own when the price service (Brick Owl)
 * knows that one. null: only the estimate is left. */
function pricedNumber(fig: repo.ManualMinifig, stock: FigSources['stock']): string | null {
  if (fig.bl_fig_number) return String(fig.bl_fig_number);
  const own = fig.fig_number;
  return hasPrice(stock.get(`${own}|N`)) || hasPrice(stock.get(`${own}|U`)) ? own : null;
}

/** A figure's price in one condition: a real one from the cache, else the
 * estimate from its parts (the job computes it); what is missing is reported for the job. */
function figPrice(fig: repo.ManualMinifig, cond: ConditionState, q: FigSources): MinifigPrice {
  const number = pricedNumber(fig, q.stock);
  if (number) {
    const p = priceFromCachedRows(c => q.stock.get(`${number}|${c}`), cond, q.ttl, q.now, q.seen);
    if (p.pending) q.isMissing.push({ kind: 'minifig', number, condition: cond });
    return p;
  }
  const s = q.estimates.get(`${fig.fig_number}|${cond}`);
  if (s) {
    q.seen(s, isStale(s.fetched_at, q.ttl, q.now));
    return {
      min_price: 0,
      avg_price: s.price,
      max_price: 0,
      qty_avg_price: s.price,
      from_cache: true,
      estimated_from_parts: true as const,
      coverage: s.coverage,
    };
  }
  q.isMissing.push({ kind: 'estimate', number: fig.fig_number, condition: cond });
  return { min_price: 0, avg_price: 0, max_price: 0, qty_avg_price: 0, from_cache: false, pending: true as const };
}

/** One implementation for session route and token API. */
export async function valueMinifigs(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope) {
  return (await traceMinifigs(k, viewerId, idsChoice)).response;
}

/** What the profit calculation has already read; the pieces then do not read it again. */
export type Known = { currency: string; ttl: number };

async function knownOr(k: FinancesContext, viewerId: number, known?: Known): Promise<[string, number]> {
  if (known) return [known.currency, known.ttl];
  const read = await k.settings.userValues(viewerId, { currency: DEFAULT_CURRENCY }, ['price_cache_ttl']);
  return [read.user.currency, read.global.price_cache_ttl];
}

export async function traceMinifigs(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope, known?: Known) {
  const uids = asIds(await k.household.scopeFrom(idsChoice));
  const [currency, ttl] = await knownOr(k, viewerId, known);
  const manualFigs = await k.holdings.manualMinifigsToValuation(uids);
  if (!manualFigs.length)
    return {
      response: {
        currency,
        figs: [],
        ...total([]),
        foreign_currency_purchases: 0,
        converted_purchase_prices: 0,
        prices_pending: 0,
      },
      traces: [] as ItemTrace[],
    };

  const acqByFig = await loadManualAcquisitions(k, uids, 'fig', currency);
  const [figStock, estimates] = await Promise.all([
    preloadMinifigPrices(
      k,
      manualFigs.map(f => String(f.bl_fig_number || f.fig_number)),
      currency,
    ),
    k.marketPrices.estimatedMinifigsPrices(
      manualFigs.filter(f => !f.bl_fig_number).map(f => f.fig_number),
      currency,
    ),
  ]);
  const isMissing: Item[] = [];
  const traces: ItemTrace[] = [];
  const tracker = rowTracker();

  const rows = manualFigs.map(fig => {
    // Per occurring condition: a copy bought new gets the new price,
    // even if another one is used.
    const key = fig.fig_number;
    const acqs = acqByFig.get(`${fig.user_id}|${key}`) || [];
    const { priceMap, priceData } = pricesPerState(key, conditionsOf(acqs), cond =>
      figPrice(fig, cond, { stock: figStock, estimates, ttl, now: k.clock.now(), seen: tracker.seen, isMissing }),
    );
    const { split, ...value } = valueManual(key, acqs, priceMap, fig.quantity || 1);
    const seen = tracker.take();
    const number = pricedNumber(fig, figStock);
    if (seen.due)
      for (const b of split)
        isMissing.push(
          number
            ? { kind: 'minifig', number, condition: b.condition }
            : { kind: 'estimate', number: key, condition: b.condition },
        );
    traces.push({
      split,
      history: number
        ? { kind: 'fig', number, color: 0, estimated: false }
        : { kind: 'fig', number: key, color: 0, estimated: true },
      pricedAt: seen.oldest,
    });
    return { ...fig, ...priceData, ...value };
  });
  const results = await k.household.attachOwners(uids, rows);
  return {
    response: {
      currency,
      figs: results,
      ...total(results),
      foreign_currency_purchases: foreignPurchasePrices(acqByFig),
      converted_purchase_prices: countFlagged([...acqByFig.values()].flat(), 'purchase_price_converted'),
      prices_pending: await rememberPricesForAccountBefore(k, viewerId, currency, isMissing),
    },
    traces,
  };
}

export async function valueParts(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope) {
  return (await traceParts(k, viewerId, idsChoice)).response;
}

/** The answer for an account without manual parts. @param currency the viewer's currency */
function noParts(currency: string) {
  return {
    response: {
      currency,
      parts: [],
      ...total([]),
      foreign_currency_purchases: 0,
      converted_purchase_prices: 0,
      prices_pending: 0,
    },
    traces: [] as ItemTrace[],
  };
}

/** What the list shows of a part besides its value. */
function partColumns(part: repo.ManualPart, acqs: repo.ManualEntry[]) {
  return {
    id: part.id,
    user_id: part.user_id,
    part_number: part.part_number,
    bl_part_number: part.bl_part_number,
    part_name: part.part_name,
    color_id: part.color_id ?? NO_COLOR,
    color_name: part.color_name,
    color_hex: part.color_hex,
    quantity: part.quantity || 1,
    image_url: part.image_url,
    image_local: part.image_local,
    // The newest acquisition; the web app only uses the value as a fallback.
    unit_price: acqs.at(-1)?.unit_price ?? null,
  };
}

export async function traceParts(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope, known?: Known) {
  const uids = asIds(await k.household.scopeFrom(idsChoice));
  const [currency, ttl] = await knownOr(k, viewerId, known);
  const manualParts = await k.holdings.manualPartsToValuation(uids);
  if (!manualParts.length) return noParts(currency);

  const blNumber = (p: repo.ManualPart) => String(p.bl_part_number || p.part_number);
  const numberOf = await loadBlNumbersBefore(k, manualParts.map(blNumber));
  const acqByPart = await loadManualAcquisitions(k, uids, 'part', currency);
  const colorOf = await blColorResolver(k);
  const partStock = await preloadPartPrices(
    k,
    manualParts.map(p => ({
      partNumber: blNumber(p),
      rbColorId: p.color_id ?? NO_COLOR,
    })),
    currency,
    { colorOf, numberOf },
  );
  const isMissing: Item[] = [];

  const done = manualParts.map(part => {
    const key = `${part.part_number}|${part.color_id ?? NO_COLOR}`;
    const acqs = acqByPart.get(`${part.user_id}|${key}`) || [];
    const stockKey = partKey(numberOf(blNumber(part)), part.color_id ?? NO_COLOR, colorOf);
    const tracker = rowTracker();
    const { priceMap, priceData } = pricesPerState(key, conditionsOf(acqs), cond => {
      const p = priceFromCachedRows(c => partStock.get(`${stockKey}|${c}`), cond, ttl, k.clock.now(), tracker.seen);
      if (p.pending)
        isMissing.push({ kind: 'part', number: blNumber(part), color: part.color_id ?? NO_COLOR, condition: cond });
      return p;
    });
    const { split, ...value } = valueManual(key, acqs, priceMap, part.quantity || 1);
    const seen = tracker.take();
    if (seen.due)
      for (const b of split)
        isMissing.push({
          kind: 'part',
          number: blNumber(part),
          color: part.color_id ?? NO_COLOR,
          condition: b.condition,
        });
    const [historyNumber = '', historyColor = '0'] = stockKey.split('|');
    const trace: ItemTrace = {
      split,
      history: { kind: 'part', number: historyNumber, color: Number(historyColor) || 0, estimated: false },
      pricedAt: seen.oldest,
    };
    // After ...priceData so that the weighted value wins.
    return { row: { ...partColumns(part, acqs), ...priceData, ...value }, trace };
  });

  const results = await k.household.attachOwners(
    uids,
    done.map(d => d.row),
  );
  return {
    response: {
      currency,
      parts: results,
      ...total(results),
      foreign_currency_purchases: foreignPurchasePrices(acqByPart),
      converted_purchase_prices: countFlagged([...acqByPart.values()].flat(), 'purchase_price_converted'),
      prices_pending: await rememberPricesForAccountBefore(k, viewerId, currency, isMissing),
    },
    traces: done.map(d => d.trace),
  };
}
