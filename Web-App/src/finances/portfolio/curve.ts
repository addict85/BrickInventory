import type { FinancesContext } from '../context';
import type { Position } from '../calculation/profitLoss';
import type { CurveKeys, HistorySeries } from '../repository/portfolioCurve';

/** A point of the value curve: its calendar day and the value of the positions then. */
export interface CurvePoint {
  date: string;
  value: number;
}

export type Period = 'week' | 'month' | 'year' | 'max';
export const PERIODS: readonly Period[] = ['week', 'month', 'year', 'max'];
const WINDOW_DAYS: Record<Period, number | null> = { week: 7, month: 30, year: 365, max: null };

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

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

/** An item's last price per bucket, and the first price of its history: there the curve begins. */
interface Series {
  first: number;
  last: Map<string, number>;
}

/** Carried over gaps and held at the first price before its record: the curve shows today's holdings, so
 * a late history is no growth. */
function priceAt(series: Series | undefined, buckets: string[]): number[] | null {
  if (!series) return null;
  let carry = series.first;
  return buckets.map((b, i) => {
    // In the curve's first bucket the first price stands for the item, not the last of that bucket.
    if (i > 0) carry = series.last.get(b) ?? carry;
    return carry;
  });
}

/**
 * Weighted per condition like the cards; a position without history is flat at today's price. The last
 * point is `endValue`, so the curve ends where the cards stand.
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
  let rows = await k.portfolioCurve.historySeries(currency, keys, resolution, days);
  // One month only says nothing about a trend: then by day, as in the shorter periods.
  if (resolution === 'month' && bucketsOf(rows).length < 2) {
    resolution = 'day';
    rows = await k.portfolioCurve.historySeries(currency, keys, resolution, days);
  }
  const todayBucket = resolution === 'month' ? today.slice(0, 7) : today;
  const buckets = bucketsOf(rows).filter(b => b < todayBucket);
  const dates = bucketDates(rows, buckets);
  const series = new Map<string, Series>();
  for (const r of rows)
    series.set(`${itemKey(r)}|${r.condition}`, {
      first: r.first_price,
      last: new Map(r.points.map(([bucket, , price]) => [bucket, price])),
    });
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
        return { quantity: part.quantity, prices: priceAt(own ?? other, buckets) };
      })
    : [];
  if (!curves.length || curves.some(c => !c.prices)) {
    for (let i = 0; i < totals.length; i++) totals[i]! += p.current_price * p.quantity;
    return;
  }
  for (const c of curves) for (let i = 0; i < totals.length; i++) totals[i]! += c.prices![i]! * c.quantity;
}

const bucketsOf = (rows: HistorySeries[]) => [...new Set(rows.flatMap(r => r.points.map(p => p[0])))].sort();

/** A bucket stands at its last recorded day; the first one at its first, so every period
 * begins where its data begins. */
function bucketDates(rows: HistorySeries[], buckets: string[]): string[] {
  const last = new Map<string, string>();
  let first = '';
  for (const r of rows) {
    if (!first || r.first_day < first) first = r.first_day;
    for (const [bucket, day] of r.points) if (day > (last.get(bucket) ?? '')) last.set(bucket, day);
  }
  return buckets.map((b, i) => (i === 0 ? first : last.get(b)!));
}
