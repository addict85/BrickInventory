/** BrickLink numbers for Rebrickable parts and colours, cached for minutes: a price run asks
 * for the same few thousand again and again. */
import { NO_COLOR } from '../../contract/input';
import { attempts } from '../../infra/result';
import type { FinancesContext } from '../context';
import type { Clock } from '../../infra/clock';

// Memory for two translation tables that do not change during
// a valuation; per part the query would otherwise cost most of the time.
const SUPPLEMENT_TTL_MS = 10 * 60 * 1000;
// When exceeded it is cleared instead of evicted one by one: a handful of
// users, small tables (like _tokenCache in src/account/deviceAuth/tokenCache.ts).
const SUPPLEMENT_MAX = 5000;
// A number without a mapping row is remembered only this long: long enough for one valuation, which asks for
// it per row, short enough that a mapping added by the next catalog lookup applies soon.
const MISS_TTL_MS = 30 * 1000;

/** A `null` (nothing found) from ask() is not remembered, only a miss of the bulk load (rememberMiss). The
 * loader comes with each call, not with the table: the table outlives the request, the loader belongs to its
 * access (inside a transaction its `t`). */
function lookupTable<S, W>(clock: Clock) {
  const memo = new Map<S, { value: W; time: number }>();
  const misses = new Map<S, number>();
  const missFresh = (key: S, now: number) => now - (misses.get(key) ?? -Infinity) < MISS_TTL_MS;
  const ask = async (key: S, load: (key: S) => Promise<W | null>): Promise<W | null> => {
    const now = clock.now();
    const hits = memo.get(key);
    if (hits && now - hits.time < SUPPLEMENT_TTL_MS) return hits.value;
    if (missFresh(key, now)) return null;
    const value = await load(key);
    if (value == null) {
      memo.delete(key);
      return null;
    }
    if (memo.size >= SUPPLEMENT_MAX) memo.clear();
    memo.set(key, { value, time: now });
    return value;
  };
  // No clearing: the source tables are only extended, a hit stays correct.
  /** What is remembered without asking: the value, null for a fresh miss, undefined for neither. */
  ask.known = (key: S): W | null | undefined => {
    const now = clock.now();
    const hits = memo.get(key);
    if (hits && now - hits.time < SUPPLEMENT_TTL_MS) return hits.value;
    return missFresh(key, now) ? null : undefined;
  };
  ask.rememberMiss = (key: S) => {
    if (misses.size >= SUPPLEMENT_MAX) misses.clear();
    misses.set(key, clock.now());
  };
  ask.remember = (key: S, value: W) => {
    if (memo.size >= SUPPLEMENT_MAX) memo.clear();
    memo.set(key, { value, time: clock.now() });
  };
  return ask;
}

/** The whole table (about 200 rows), loaded once per access and shared: per key
 * every unknown color would remain a query of its own, parallel valuators would each load it themselves. */
type ColorState = { memo: Map<number, number> | null; time: number; load: Promise<Map<number, number>> | null };
async function colorChart(k: FinancesContext): Promise<Map<number, number>> {
  const st = k.compartments.slot<ColorState>('colorChart', () => ({ memo: null, time: 0, load: null }));
  const now = k.clock.now();
  if (st.memo && now - st.time < SUPPLEMENT_TTL_MS) return st.memo;
  if (st.load) return st.load;
  st.load = (async () => {
    const memo = await k.bricklink.blColorChart();
    // An EMPTY table is NOT remembered: before the first reconciliation it is empty,
    // and refusing every translation for ten minutes would mean ignoring the reconciliation.
    if (memo.size) Object.assign(st, { memo, time: now });
    return memo;
  })();
  try {
    return await st.load;
  } finally {
    st.load = null;
  }
}

/** NO_COLOR becomes 0 at BrickLink, Rebrickable's 0 is black. @returns null if the map
 * is not readable: with the Rebrickable color the price of another part would come back. */
export async function resolveBlColorId(k: FinancesContext, rbColorId: number): Promise<number | null> {
  if (rbColorId == null || rbColorId === NO_COLOR) return 0;
  return (await blColorResolver(k))(rbColorId);
}

/** The chart read once for a whole valuation: an empty chart is not remembered across requests (see
 * colorChart), so asking per part would read the table once per part. */
export async function blColorResolver(k: FinancesContext): Promise<(rbColorId: number) => number | null> {
  const memo = await attempts('prices:color-map', colorChart(k));
  return rbColorId => {
    if (rbColorId == null || rbColorId === NO_COLOR) return 0;
    if (!memo.ok) return null;
    const hits = memo.value.get(Number(rbColorId));
    return hits != null ? Number(hits) : rbColorId;
  };
}

// Without translation BrickLink answers RB numbers with 404. One source
// (bl_mapping), so that two places do not drift apart. One memory per set of services.
const blPart = (k: FinancesContext) => k.compartments.slot('blPart', () => lookupTable<string, string>(k.clock));

/** With `account`, that account's own mapping first (migration 0094); it bypasses the
 * shared memory because it only applies to this account. */
export async function resolveBlPartNumber(k: FinancesContext, partNumber: string, account: number | null = null) {
  // No catch: with the Rebrickable number the price of another part would come back.
  if (account !== null) return (await k.bricklink.blFetchNumber('part', partNumber, account)) ?? partNumber;
  return (await blPart(k)(partNumber, n => k.bricklink.blFetchNumber('part', n))) ?? partNumber;
}

/** Translates a part number to BrickLink's without a query, for the numbers it was built with. */
export type BlNumberOf = (partNumber: string) => string;

/** All numbers of one valuation in one query. The caller translates through the returned function, not through
 * the shared memory: that one holds SUPPLEMENT_MAX numbers and misses for seconds, so a larger stock would fall
 * back to one query per part. The memory is filled along for later single lookups. */
export async function loadBlNumbersBefore(k: FinancesContext, partNumbers: string[]): Promise<BlNumberOf> {
  const memory = blPart(k);
  const numbers = new Map<string, string>();
  const open: string[] = [];
  for (const n of new Set(partNumbers.filter(Boolean).map(String))) {
    const known = memory.known(n);
    if (known === undefined) open.push(n);
    else numbers.set(n, known ?? n);
  }
  // The query lives in src/catalog/bricklink/blMapping.ts.
  const found = new Map(open.length ? await k.bricklink.blFetchNumbers('part', open) : []);
  for (const n of open) {
    const bl = found.get(n);
    if (bl != null) memory.remember(n, bl);
    else memory.rememberMiss(n);
    numbers.set(n, bl ?? n);
  }
  return n => numbers.get(n) ?? n;
}
