/** Axes of the value chart, computed once on the server so that both apps draw the same
 * picture: they only place the fractions and format the labels for their language. */

/** Values in steps of 1, 2 or 5 times a power of ten (nobody reads 4'219 / 4'441). */
export function niceTicks(min: number, max: number, target = 5): number[] {
  let lo = min,
    hi = max;
  if (!(hi > lo)) {
    const d = Math.abs(hi) * 0.1 || 1;
    lo -= d;
    hi += d;
  }
  const raw = (hi - lo) / Math.max(1, target - 1);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(f => f * p).find(x => x >= raw * 0.999) ?? 10 * p;
  // Never below zero: a collection has no negative value, an axis down to −5'000 wastes the height.
  const from = Math.max(0, Math.floor(lo / step + 1e-9) * step);
  const to = Math.ceil(hi / step - 1e-9) * step;
  const out: number[] = [];
  for (let v = from; v <= to + step / 2; v += step) out.push(Number(v.toPrecision(12)));
  return out.length > 1 ? out : [from, from + step];
}

const DAY_MS = 864e5;
const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;
const isoOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** Where a day lies between the first and the last one; one day alone sits at the end. */
export function timeFraction(first: string, last: string) {
  const a = dayNumber(first),
    span = dayNumber(last) - a;
  return (iso: string) => (span > 0 ? Math.round(((dayNumber(iso) - a) / span) * 10000) / 10000 : 1);
}

export interface TimeTick {
  date: string;
  label_kind: 'day' | 'month';
}

/** Ticks at midnights up to three months, beyond that at month starts, at most `max` of them. */
export function timeTicks(first: string, last: string, max = 6): TimeTick[] {
  const a = dayNumber(first),
    b = dayNumber(last);
  if (b - a <= 92) {
    const n = [1, 2, 7, 14, 31].find(x => (b - a) / x <= max - 1) ?? 31;
    const out: TimeTick[] = [];
    for (let d = a; d <= b; d += n) out.push({ date: isoOf(d), label_kind: 'day' });
    return out;
  }
  const months = (b - a) / 30.44;
  const n = [1, 2, 3, 6, 12, 24, 60].find(x => months / x <= max) ?? 60;
  let y = +first.slice(0, 4),
    m = +first.slice(5, 7) - 1;
  // From the first month start inside the range, on multiples of n months.
  if (+first.slice(8, 10) > 1) m += 1;
  while (m % n) m += 1;
  const out: TimeTick[] = [];
  for (;;) {
    const date = isoOf(Date.UTC(y + Math.floor(m / 12), m % 12, 1) / DAY_MS);
    if (date > last) break;
    out.push({ date, label_kind: 'month' });
    m += n;
  }
  return out;
}
