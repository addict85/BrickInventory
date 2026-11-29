import type { FinancesContext } from '../context';
import type { Position } from '../calculation/profitLoss';
import type { CurveKeys, HistoryBucket } from '../repository/portfolioCurve';

/** A point of the value curve: its calendar day and the value of the positions then. */
export interface CurvePoint {
  date: string;
  value: number;
}

export type Period = 'week' | 'month' | 'year' | 'max';
export const PERIODS: readonly Period[] = ['week', 'month', 'year', 'max'];
const WINDOW_DAYS: Record<Period, number | null> = { week: 7, month: 30, year: 365, max: null };

const pad = (n: number) => String(n).padStart(2, '0');
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const itemKey = (h: { kind: string; number: string; color: number; estimated: boolean }) =>
  `${h.kind}|${h.number}|${h.color}|${h.estimated ? 1 : 0}`;

function keysOf(positions: Position[]): CurveKeys {
  const keys: CurveKeys = { sets: [], partNumbers: [], partColors: [], figNumbers: [], figEstimated: [] };
  for (const p of positions) {
    const h = p.trace.history;
    if (!h) continue;
    if (h.kind === 'set') keys.sets.push(h.number);
    else if (h.kind === 'part') {
      keys.partNumbers.push(h.number);
      keys.partColors.push(h.color);
    } else {
      keys.figNumbers.push(h.number);
      keys.figEstimated.push(h.estimated);
    }
  }
  return keys;
}

/** An item's prices per bucket: the last one, and the first one for where the curve begins. */
type Series = Map<string, { last: number; first: number }>;

/** Price per bucket for one item and condition, carried forward over gaps and, before its
 * first record, held at that first price: the curve shows TODAY's holdings over time, so a
 * position whose history starts late does not appear as growth of the collection. The first
 * bucket takes its first price, so a period by month begins where the one by day begins. */
function priceAt(series: Series | undefined, buckets: string[]): number[] | null {
  if (!series?.size) return null;
  const first = buckets.find(b => series.has(b));
  let carry = first === undefined ? 0 : series.get(first)!.first;
  return buckets.map((b, i) => {
    const p = series.get(b);
    if (p) carry = i === 0 ? p.first : p.last;
    return carry;
  });
}

/**
 * The value of exactly these positions over the period, from the price histories of sets, parts
 * and figures, weighted per condition like the cards. A position without any history is flat at
 * today's price: there is nothing to reconstruct, and leaving it out would make the curve end
 * below the market value. The last point is today with `endValue`, the cards' market value, so
 * the curve ends where the cards stand by construction.
 */
export async function valueCurve(
  k: FinancesContext,
  currency: string,
  positions: Position[],
  period: Period,
  endValue: number,
): Promise<{ points: CurvePoint[]; resolution: 'day' | 'month' }> {
  const today = dayOf(k.clock.date());
  if (!positions.length) return { points: [], resolution: 'day' };
  const keys = keysOf(positions);
  const days = WINDOW_DAYS[period];
  let resolution: 'day' | 'month' = period === 'year' || period === 'max' ? 'month' : 'day';
  let rows = await k.portfolioCurve.historyBuckets(currency, keys, resolution, days);
  // One month only says nothing about a trend: then by day, as in the shorter periods.
  if (resolution === 'month' && new Set(rows.map(r => r.bucket)).size < 2) {
    resolution = 'day';
    rows = await k.portfolioCurve.historyBuckets(currency, keys, resolution, days);
  }
  const todayBucket = resolution === 'month' ? today.slice(0, 7) : today;
  const buckets = [...new Set(rows.map(r => r.bucket))].filter(b => b < todayBucket).sort();
  const dates = bucketDates(rows, buckets);
  const series = new Map<string, Series>();
  for (const r of rows) {
    const key = `${itemKey(r)}|${r.condition}`;
    const s: Series = series.get(key) ?? new Map();
    series.set(key, s);
    s.set(r.bucket, { last: r.price, first: r.first_price });
  }
  const totals = buckets.map(() => 0);
  for (const p of positions) addPosition(totals, p, series, buckets);
  const points = buckets.map((_, i) => ({ date: dates[i]!, value: Math.round(totals[i]! * 100) / 100 }));
  points.push({ date: today, value: endValue });
  return { points, resolution };
}

function addPosition(totals: number[], p: Position, series: Map<string, Series>, buckets: string[]) {
  const h = p.trace.history;
  const curves = h
    ? p.trace.split.map(part => {
        const own = series.get(`${itemKey(h)}|${part.condition}`);
        const other = series.get(`${itemKey(h)}|${part.condition === 'N' ? 'U' : 'N'}`);
        return { quantity: part.quantity, prices: priceAt(own?.size ? own : other, buckets) };
      })
    : [];
  if (!curves.length || curves.some(c => !c.prices)) {
    for (let i = 0; i < totals.length; i++) totals[i]! += p.current_price * p.quantity;
    return;
  }
  for (const c of curves) for (let i = 0; i < totals.length; i++) totals[i]! += c.prices![i]! * c.quantity;
}

/** A bucket stands at its last recorded day; the first one at its first, so every period
 * begins where its data begins. */
function bucketDates(rows: HistoryBucket[], buckets: string[]): string[] {
  const first = new Map<string, string>(),
    last = new Map<string, string>();
  for (const r of rows) {
    if (!first.has(r.bucket) || r.first_day < first.get(r.bucket)!) first.set(r.bucket, r.first_day);
    if (!last.has(r.bucket) || r.last_day > last.get(r.bucket)!) last.set(r.bucket, r.last_day);
  }
  return buckets.map((b, i) => (i === 0 ? first.get(b)! : last.get(b)!));
}
