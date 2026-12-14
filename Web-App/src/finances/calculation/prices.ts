/** The PRICE LAYER of the finance part: BrickLink, price cache, daily quota
 * and BL numbers. A file of its own because valuation and profit calculation stand
 * on it, not the other way round. */

import type { CachedSetPriceRow } from '../repository/priceCache';
import { type CatalogEntry, hasPrice, marketPriceFrom, withoutBricklinkPrice } from '../../catalog';
import { asIds } from '../../household';
import { reportError } from '../../infra/error';
import { DomainError, failDomain } from '../../infra/errorTexts';
import { withVersion } from '../../contract/setNumber';
import { effectiveCondition } from './condition';
import type { FinancesContext } from '../context';
import { log } from '../../infra/log';
import { resolveBlColorId, resolveBlPartNumber } from './blLookup';

/** Whose DATA is calculated; whose SETTINGS apply is said by `viewerId`. */
export type { Scope } from '../../household';

type PriceRow = { avg_price?: unknown; fetched_at?: string | Date | null } | null | undefined;

/** `string | number` because the setting comes from the database as text;
 * the calculators' `parseInt(String(…))` is therefore load-bearing. */
export type Hours = string | number;

/** THE condition resolution for a set — one, because several versions of their own
 * had drifted apart. */
export async function conditionForSet(
  k: FinancesContext,
  uid: number | number[],
  setNumber: string,
): Promise<'N' | 'U'> {
  // Scope instead of a bare ID: the set often belongs to a sub-account.
  const row = await k.holdings.setStateCounter(asIds(uid), setNumber);
  return effectiveCondition(row);
}

// 'U', because the used price matches the collection's resale value;
// the other condition serves as fallback.
export const DEFAULT_PRICE_CONDITION = 'U';

/** Shorter than the TTL window so that a fallback (sold → stock) is
 * requested again at all. */
const ZERO_PRICE_TTL_HOURS = 6;

/** The one place that defines "fresh". */
export function emptyPriceCache(k: FinancesContext): Promise<void> {
  return k.priceCache.deleteAllSetPrices();
}

export async function priceFromCache(
  k: FinancesContext,
  setNumber: string,
  condition: string,
  currency: string,
  ttlHours: number,
) {
  return k.priceCache.setPriceFresh(setNumber, condition, currency, ttlHours);
}

export function cacheUsable(row: PriceRow, ttlHours: number, now: number) {
  if (!row) return false;
  // avg_price is numeric, and pg delivers numeric as a string.
  if (hasPrice(row)) return true;
  // 0 entry: trust only briefly, retry afterwards.
  if (!row.fetched_at) return false;
  const ageH = (now - new Date(row.fetched_at).getTime()) / 3600000;
  return ageH < Math.min(ZERO_PRICE_TTL_HOURS, ttlHours);
}

export interface PriceLeader {
  min_price?: unknown;
  avg_price?: unknown;
  max_price?: unknown;
  qty_avg_price?: unknown;
  total_quantity?: unknown;
}

/** Cache first, then (only with a price) history point. @returns the numbers read */
export async function savePrice(
  k: FinancesContext,
  setNumber: string,
  condition: string,
  currency: string,
  g: PriceLeader | null | undefined,
) {
  const min = parseFloat(String(g?.min_price ?? 0)) || 0;
  const avg = parseFloat(String(g?.avg_price ?? 0)) || 0;
  const max = parseFloat(String(g?.max_price ?? 0)) || 0;
  const qavg = parseFloat(String(g?.qty_avg_price ?? 0)) || 0;
  const qty = parseInt(String(g?.total_quantity ?? 0), 10) || 0;

  // A zero is written as well: it is the information "no price" and holds back
  // the next fetch; for how long is decided by cacheUsable().
  const price = { min, avg, max, qavg, qty };
  // Cache and history together: a cache without its history point would hold back
  // the next fetch, and nobody would fill the gap in the history any more.
  await k.transact(async t => {
    await t.priceCache.rememberSetPrice(setNumber, condition, currency, price);
    // The same rule as the job's daily snapshot: a history with two
    // recording rules would have gaps.
    if (hasPrice({ avg_price: avg, qty_avg_price: qavg }))
      await t.priceCache.rememberSetHistory(setNumber, condition, currency, price);
  });
  return price;
}

export interface PriceData {
  min_price: number;
  avg_price: number;
  max_price: number;
  qty_avg_price: number;
  from_cache: boolean;
  condition_used?: string;
  is_fallback?: true;
  /** Freshly checked, but BrickLink knows no price. */
  no_price?: true;
  bl_unknown?: true;
  /** Not in the cache: the job "preise_nachladen" fetches it. */
  pending?: true;
  error?: string;
}
type CacheRow = {
  min_price?: unknown;
  avg_price?: unknown;
  max_price?: unknown;
  qty_avg_price?: unknown;
  fetched_at?: string | Date | null;
};
const WITHOUT_PRICE = { min_price: 0, avg_price: 0, max_price: 0, qty_avg_price: 0 } as const;
export const numberFrom = (v: unknown) => Number(v) || 0;
/** avg_price carries the market price: all consumers read it, a 0 would appear as "0.00". */
const fromRow = (row: CacheRow, extra: Partial<PriceData> = {}): PriceData => ({
  min_price: numberFrom(row.min_price),
  avg_price: marketPriceFrom(row) ?? 0,
  max_price: numberFrom(row.max_price),
  qty_avg_price: numberFrom(row.qty_avg_price),
  from_cache: true,
  ...extra,
});

/** What distinguishes set, part and figure; all three share the flow. */
export interface PriceSource {
  name: string;
  read(condition: string): Promise<CacheRow | null | undefined> | CacheRow | null | undefined;
  ask(condition: string): Promise<PriceLeader | null | undefined>;
  remember(condition: string, g: PriceLeader | null | undefined): Promise<CacheRow>;
}

/** null: the fetch failed; whether that is an error is decided by the flow. */
async function fetchCached(q: PriceSource, condition: string): Promise<CacheRow | null> {
  try {
    return await q.remember(condition, await q.ask(condition));
  } catch (e) {
    // Exception: fetchPriceWithFallback turns null into the fallback or a domain error.
    reportError(`price-fetch:${q.name} ${condition}`, e);
    return null;
  }
}

/** "No price" is an answer (no_price); if every fetch fails without a fresh answer in the
 * cache, that is an error, so that the wishlist shows "not loaded" instead of "none". */
export async function fetchPriceWithFallback(
  k: FinancesContext,
  q: PriceSource,
  condition: string,
  ttl: number,
): Promise<PriceData> {
  const other = condition === 'N' ? 'U' : 'N';
  const row = await q.read(condition);
  if (hasPrice(row)) return fromRow(row!);
  const knownEmpty = cacheUsable(row, ttl, k.clock.now());
  let pd: CacheRow | null = null;
  if (!knownEmpty) {
    if (!(await k.externalSources.quotaFree('bricklink')).allowed) failDomain('too_many', 'bricklink_daily_limit');
    pd = await fetchCached(q, condition);
    if (hasPrice(pd)) return fromRow(pd!, { from_cache: false, condition_used: condition });
  }
  const zf = await q.read(other);
  if (hasPrice(zf)) return fromRow(zf!, { condition_used: other, is_fallback: true });
  if (knownEmpty && cacheUsable(zf, ttl, k.clock.now())) return { ...WITHOUT_PRICE, from_cache: true, no_price: true };
  const free = (await k.externalSources.quotaFree('bricklink')).allowed;
  const pd2 = free ? await fetchCached(q, other) : null;
  if (hasPrice(pd2)) return fromRow(pd2!, { from_cache: false, condition_used: other, is_fallback: true });
  if (knownEmpty || pd || pd2) return { ...WITHOUT_PRICE, from_cache: !pd && !pd2, no_price: true };
  return free ? failDomain('not_found', 'no_bricklink_price') : failDomain('too_many', 'bricklink_daily_limit');
}

/** On capture a failed fetch means "none"; the exhausted quota stays an error. */
export async function priceOrNone(fetch: Promise<PriceData>): Promise<PriceData | null> {
  try {
    return await fetch;
  } catch (e) {
    if (e instanceof DomainError && e.code === 'no_bricklink_price') return null;
    throw e;
  }
}

export const hours = (ttlHours: Hours) => Math.max(1, parseInt(String(ttlHours), 10) || 24);

export async function fetchPrice(
  k: FinancesContext,
  setNumber: string,
  condition: string,
  guideType: string,
  currency: string,
  ttlHours: Hours,
  pre: { catalog: Map<string, CatalogEntry>; cache: Map<string, CachedSetPriceRow> } | null = null,
): Promise<PriceData> {
  // withVersion() on the preloaded path too: the map comes from catalog_cache,
  // i.e. under the same spelling as the table.
  const catalogRow = pre?.catalog
    ? pre.catalog.get(withVersion(setNumber)) || null
    : await k.catalog.catalogEntry(setNumber);
  if (withoutBricklinkPrice(catalogRow, k.clock.now()))
    return { ...WITHOUT_PRICE, from_cache: true, no_price: true, bl_unknown: true };
  const ttl = hours(ttlHours);
  const source: PriceSource = {
    name: `Price ${setNumber}`,
    read: c =>
      pre?.cache ? pre.cache.get(`${setNumber}|${c}`) || null : priceFromCache(k, setNumber, c, currency, ttl),
    ask: c => k.catalog.priceGuide(setNumber, c, guideType, currency),
    remember: async (c, g) => {
      const p = await savePrice(k, setNumber, c, currency, g);
      log.info(`  Price ${setNumber} cond=${c}: avg=${p.avg} qty_avg=${p.qavg}`);
      return { min_price: p.min, avg_price: p.avg, max_price: p.max, qty_avg_price: p.qavg };
    },
  };
  return fetchPriceWithFallback(k, source, condition, ttl);
}

/** The one TTL of the price cache, global: the refetch job reads it there, and a per-account
 * value made valuation and profit/loss disagree about which prices were still "fresh". */
export async function priceTtlHours(k: Pick<FinancesContext, 'settings'>): Promise<number> {
  return hours((await k.settings.globalValue('price_cache_ttl', '24')) || '24');
}

/** Called with every cache row a value was read from: `stale` asks for a refetch. */
export type RowSeen = (row: CacheRow, stale: boolean) => void;

const olderThan = (row: CacheRow, ttlHours: number, now: number) =>
  !row.fetched_at || now - new Date(row.fetched_at).getTime() >= ttlHours * 3600000;

/** Only the cache: a list should not wait for BrickLink. A price counts until a newer one
 * replaces it — the TTL only reports it as due for a refetch, otherwise counts and totals
 * would drift through the day with the same holdings. Fallback to the other condition; if
 * both are freshly empty there is no price, if one is missing it is pending. */
export function priceFromStock(
  read: (condition: 'N' | 'U') => CacheRow | null | undefined,
  condition: 'N' | 'U',
  ttlHours: number,
  now: number,
  seen?: RowSeen,
): PriceData {
  const other = condition === 'N' ? 'U' : 'N';
  const entry = read(condition) ?? null;
  const used = (row: CacheRow, extra: Partial<PriceData> = {}) => {
    seen?.(row, olderThan(row, ttlHours, now));
    return fromRow(row, extra);
  };
  if (hasPrice(entry)) return used(entry!);
  const zf = read(other) ?? null;
  if (hasPrice(zf)) return used(zf!, { condition_used: other, is_fallback: true });
  if (cacheUsable(entry, ttlHours, now) && cacheUsable(zf, ttlHours, now))
    return { ...WITHOUT_PRICE, from_cache: true, no_price: true };
  return { ...WITHOUT_PRICE, from_cache: false, pending: true };
}

export function setPriceFromStock(
  setNumber: string,
  condition: 'N' | 'U',
  ttlHours: number,
  now: number,
  pre: { catalog: Map<string, unknown>; cache: Map<string, CacheRow> },
  seen?: RowSeen,
): PriceData {
  if (
    withoutBricklinkPrice(
      (pre.catalog.get(withVersion(setNumber)) as Parameters<typeof withoutBricklinkPrice>[0]) ?? null,
      now,
    )
  )
    return { ...WITHOUT_PRICE, from_cache: true, no_price: true, bl_unknown: true };
  return priceFromStock(c => pre.cache.get(`${setNumber}|${c}`), condition, ttlHours, now, seen);
}

export async function partKey(k: FinancesContext, partNumber: string, rbColorId: number): Promise<string> {
  return `${await resolveBlPartNumber(k, partNumber)}|${Number(await resolveBlColorId(k, rbColorId)) || 0}`;
}

export async function parallelLimit<T>(tasks: (() => Promise<T>)[], limit: number) {
  const results = new Array(tasks.length);
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const i = idx++;
      const t = tasks[i];
      if (t) results[i] = await t();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}
