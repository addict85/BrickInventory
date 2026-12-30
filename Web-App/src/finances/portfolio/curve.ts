import type { FinancesContext } from '../context';
import type { Position } from '../calculation/profitLoss';
import type { CurveKeys, HistorySeries } from '../repository/portfolioCurve';

/** A point of the value curve: its calendar day and the value of the positions then. */
export interface CurvePoint {
  date: string;
  value: number;
}

export type Period = 'week' | 'month' | 'year' | 'max';
const WINDOW_DAYS = { week: 7, month: 30, year: 365, max: null } as const satisfies Record<Period, number | null>;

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

/** The calendar of a curve: its buckets before today, the day each stands at, and the bucket of a recorded day. */
interface Calendar {
  dates: string[];
  bucketOf: Map<string, number>;
}

/** From the distinct days only: thousands of items share them. A bucket stands at its last recorded day; the
 * first one at the first day of all, so every period begins where its data begins. */
function calendarOf(rows: HistorySeries[], days: string[], bucket: (day: string) => string, today: string): Calendar {
  const buckets = [...new Set(days.map(bucket))].filter(b => b < bucket(today)).sort();
  const position = new Map(buckets.map((b, i) => [b, i]));
  const dates = buckets.map(() => '');
  const bucketOf = new Map<string, number>();
  for (const day of days) {
    const i = position.get(bucket(day));
    if (i === undefined) continue;
    bucketOf.set(day, i);
    if (day > dates[i]!) dates[i] = day;
  }
  if (dates.length) dates[0] = rows.map(r => r.first_day).sort()[0]!;
  return { dates, bucketOf };
}

/** An item's price per bucket: the last one recorded in it, carried over gaps and held at the first price before
 * its record. The curve shows today's holdings, so a late history is no growth. */
function pricesPerBucket(row: HistorySeries, { dates, bucketOf }: Calendar): Float64Array {
  const prices = new Float64Array(dates.length);
  row.days.forEach((day, n) => {
    const i = bucketOf.get(day);
    if (i !== undefined) prices[i] = row.prices[n]!;
  });
  // In the curve's first bucket the first price stands for the item, not the last of that bucket.
  prices[0] = row.first_price;
  // 0 marks a gap: a recorded price is above it (marketPriceSql).
  for (let i = 1; i < prices.length; i++) if (!prices[i]) prices[i] = prices[i - 1]!;
  return prices;
}

/** One series per item and condition from both price services: what the other one recorded before a switch goes on
 * as history, and on a day with both the one in use counts. Items without a price there today never get here (basisOf()
 * in overview.ts), so an old price cannot end in a loss that is none. */
function joined(rows: HistorySeries[]): HistorySeries[] {
  if (rows.every(r => r.chosen)) return rows;
  const perItem = new Map<string, HistorySeries[]>();
  for (const r of rows) {
    const key = `${itemKey(r)}|${r.condition}`;
    perItem.set(key, [...(perItem.get(key) ?? []), r]);
  }
  return [...perItem.values()].map(parts => {
    if (parts.length === 1) return parts[0]!;
    const points = parts
      .flatMap(r => r.days.map((day, n) => ({ day, price: r.prices[n]!, chosen: r.chosen })))
      .sort((a, b) => (a.day === b.day ? Number(a.chosen) - Number(b.chosen) : a.day < b.day ? -1 : 1));
    const first = parts.reduce((a, b) =>
      b.first_day < a.first_day || (b.first_day === a.first_day && b.chosen) ? b : a,
    );
    return { ...first, days: points.map(p => p.day), prices: points.map(p => p.price) };
  });
}

/** The value of the positions at every bucket of the series, weighted per condition like the cards; a position
 * without history is flat at today's price. */
function valueOver(
  positions: Position[],
  rows: HistorySeries[],
  bucket: (day: string) => string,
  end: CurvePoint,
): CurvePoint[] {
  const calendar = calendarOf(rows, daysOf(rows), bucket, end.date);
  const series = new Map(rows.map(r => [`${itemKey(r)}|${r.condition}`, pricesPerBucket(r, calendar)]));
  const totals = calendar.dates.map(() => 0);
  for (const p of positions) addPosition(totals, p, series);
  return [...calendar.dates.map((date, i) => ({ date, value: Math.round(totals[i]! * 100) / 100 })), end];
}

/** The curve of a period, and with it the one by day the change since the day before is read from: a curve by
 * month has no yesterday, and one across a switch of the price service would show the difference between two markets
 * as a change of the day. Both end at `endValue`, where the cards stand. `mixed`: the other service's prices are in it. */
export async function valueCurve(
  k: FinancesContext,
  currency: string,
  positions: Position[],
  period: Period,
  endValue: number,
): Promise<{ points: CurvePoint[]; resolution: 'day' | 'month'; daily: CurvePoint[]; mixed: boolean }> {
  const end = { date: dayOf(k.clock.date()), value: endValue };
  if (!positions.length) return { points: [], resolution: 'day', daily: [], mixed: false };
  const keys = keysOf(positions);
  const byDay = (read: HistorySeries[]) => {
    const rows = joined(read);
    const points = valueOver(positions, rows, sameDay, end);
    const own = read.filter(r => r.chosen);
    const mixed = own.length < read.length;
    const daily = mixed ? valueOver(positions, own, sameDay, end) : points;
    return { points, resolution: 'day' as const, daily, mixed };
  };
  if (period === 'week' || period === 'month')
    return byDay(await k.portfolioCurve.daySeries(currency, keys, WINDOW_DAYS[period]));
  const read = await k.portfolioCurve.monthSeries(currency, keys, WINDOW_DAYS[period]);
  const rows = joined(read);
  if (new Set(daysOf(rows).map(monthOf)).size < 2) {
    // One month only says nothing about a trend: then by day, as in the shorter periods.
    return byDay(await k.portfolioCurve.wholeSeries(currency, keys, WINDOW_DAYS[period]));
  }
  const recent = read
    .filter(r => r.chosen && r.recent.days.length)
    .map(r => ({ ...r, ...r.recent, first_day: r.recent.days[0]!, first_price: r.recent.prices[0]! }));
  return {
    points: valueOver(positions, rows, monthOf, end),
    resolution: 'month',
    daily: valueOver(positions, recent, sameDay, end),
    mixed: read.some(r => !r.chosen),
  };
}

const sameDay = (day: string) => day;
const monthOf = (day: string) => day.slice(0, 7);
function daysOf(rows: HistorySeries[]): string[] {
  const days = new Set<string>();
  for (const r of rows) for (const day of r.days) days.add(day);
  return [...days];
}

function addPosition(totals: number[], p: Position, series: Map<string, Float64Array>) {
  const h = p.trace.history;
  const key = h && itemKey(h);
  const curves = h
    ? p.trace.split.map(part => ({
        quantity: part.quantity,
        prices: series.get(`${key}|${part.condition}`) ?? series.get(`${key}|${part.condition === 'N' ? 'U' : 'N'}`),
      }))
    : [];
  if (!curves.length || curves.some(c => !c.prices)) {
    for (let i = 0; i < totals.length; i++) totals[i]! += p.current_price * p.quantity;
    return;
  }
  for (const c of curves) for (let i = 0; i < totals.length; i++) totals[i]! += c.prices![i]! * c.quantity;
}
