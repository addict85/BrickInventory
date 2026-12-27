import * as repo from './repository/partsList';
import { preloadImageLocals, resolveImageLocal } from '../images';
import { type RbSetPart, firstBlNumber } from '../externalSources';
import { asIds, type Viewer, type ScopeInput, type ScopeInput as Scope } from '../household';
import { isSparePart, colorId } from '../contract/input';
import { summaryFresh } from './summary';
import { clampPageSize, MAX_PAGE_SIZE, UNPAGED_LIMIT, SET_PARTS_MAX_PAGE_SIZE } from '../inventory';
import { checkFallbackInTransaction, reportError } from '../infra/error';
import { readTogether } from '../infra/area';
import { Degradations } from '../infra/result';
import { guestReading } from '../infra/accountContext';
import type { PageRequest } from '../infra/page';
import { keysetRequest, nextCursor, type KeysetRequest } from '../infra/keyset';
import { withVersion, withoutVersion } from '../contract/setNumber';
import type { PartsContext } from './context';
import { changesCursor } from './changeCursor';

/** With fallback levels (CSV cache, Rebrickable), so a set shows a parts list even
 * without its own rows. */

/** Without manual entries — those have their own view. Hex fallback from
 * rb_colors for parts without a value of their own. */
export async function partColorsQuery(k: PartsContext, userIdChoice: Viewer | Scope) {
  const userId = await k.household.scopeFrom(userIdChoice);
  // asIds(), so older callers with a bare ID keep working.
  const uids = asIds(userId);
  // From the summary (quantities there are already multiplied by the set count);
  // strict, so the webapp and the app show the same numbers.
  return k.partsList.stockColors(uids, await summaryFresh(k, uids, { strict: true }));
}

function partsFilter(query: Record<string, unknown>): repo.PartsFilter {
  const text = (v: unknown) => (v == null || v === '' ? null : String(v));
  return {
    color: text(query.color),
    category: text(query.category),
    search: text(query.search),
    searchAlso: text(query.search_also),
    spare: query.spare === '0' || query.spare === '1' ? query.spare : null,
    set_number: query.set_number ? withVersion(String(query.set_number)) : null,
    storage: text(query.storage),
    // Manual parts have their own area, not in the set's parts list.
    withoutManual: query.exclude_manual === '1' || query.exclude_manual === true,
  };
}

// The local CSV catalog first (free), then the Rebrickable API (quota).
async function partsFallbackSource(k: PartsContext, set_number: string, degradations: Degradations) {
  // Rebrickable knows some sets only without the version suffix.
  const n = withVersion(set_number),
    previous = withoutVersion(n);
  const invId = await degradations.orElse('catalog-inventory', k.catalog.newestInventory(set_number), null);
  if (invId) {
    const csvParts = await k.partsList.inventoryAsParts(invId, set_number);
    if (csvParts.length > 0)
      // page_size belongs on every return path: the client decides from it whether to
      // keep paging. Here everything comes at once, so it's the row count.
      return {
        parts: csvParts,
        total: csvParts.length,
        source: 'csv_cache',
        page_size: csvParts.length,
        ...degradations.detail(),
      };
  }

  // Fallback via runCatalogFollowUp-style lookups, only with a Rebrickable key.
  const rbKey = await k.settings.globalValue('rebrickable_api_key');
  if (rbKey) {
    for (const sn of [n, previous]) {
      const items = await degradations.orElse('rebrickable-parts', k.catalog.allSetParts(sn), []);
      if (!items?.length) continue;
      const rbParts = items
        .filter((it: RbSetPart) => !it.is_spare && it.part?.part_num)
        .map((it: RbSetPart) => ({
          part_number: it.part?.part_num ?? '',
          bl_part_number: firstBlNumber(it.part?.external_ids) || it.part?.part_num || null,
          part_name: it.part?.name || it.part?.part_num || null,
          color_id: it.color?.id ?? 0,
          color_name: it.color?.name || '',
          color_hex: it.color?.rgb || null,
          category_name: null,
          image_url: it.part?.part_img_url || null,
          image_local: null,
          is_spare: false,
          total_quantity: it.quantity,
          quantity: it.quantity,
          in_sets: set_number,
        }));
      if (rbParts.length)
        return {
          parts: rbParts,
          total: rbParts.length,
          source: 'rebrickable',
          page_size: rbParts.length,
          ...degradations.detail(),
        };
    }
  }

  return null;
}

/** Same on both paths, otherwise the webapp and the app would paginate differently. */
function resolvedPageSize(pageSize: unknown, withSet: boolean): number {
  if (!pageSize) return UNPAGED_LIMIT;
  const upperLimit = withSet ? SET_PARTS_MAX_PAGE_SIZE : MAX_PAGE_SIZE;
  return Math.min(upperLimit, Math.max(1, parseInt(String(pageSize), 10) || 100));
}

export function partAsResponse({ sort_key: _key, ...r }: repo.PartRow & { sort_key?: string }) {
  // The Kotlin model carries is_spare as a boolean; a '0' would fail the whole page.
  return {
    ...r,
    total_quantity: parseInt(String(r.total_quantity), 10) || 0,
    is_spare: isSparePart(r.is_spare),
    image_local: resolveImageLocal(r.image_local) ?? null,
  };
}

/** Keyset mode answers with the cursor of the next page; the total comes from the first page's cursor. */
function keysetDetail(
  keyset: KeysetRequest | null,
  rows: (repo.PartRow & { sort_key?: string })[],
  size: number,
  order: repo.PartsOrder,
  counted: number | null,
) {
  const total = counted ?? keyset?.knownTotal ?? 0;
  if (!keyset) return { total };
  return { total, next_cursor: nextCursor(rows, size, total, r => repo.partsSortKey(order, r)) };
}

async function tryPartsSummary(
  k: PartsContext,
  userId: Scope,
  o: Record<string, unknown>,
  keyset: KeysetRequest | null,
) {
  const uids = asIds(userId);
  // null means: the live query takes over. Fresh only if every account is.
  if (!(await summaryFresh(k, uids))) return null;
  const size = resolvedPageSize(o.page_size, !!o.set_number);
  const pg = Math.max(1, parseInt(String(o.page), 10) || 1);
  const order = repo.partsOrder(o.order);
  try {
    const { total, rows } = await k.partsList.pageFromSummary(uids, partsFilter(o), {
      size: size,
      offset: (pg - 1) * size,
      withSets: !!o.withSets,
      order,
      after: keyset?.after ?? null,
      count: keyset?.knownTotal == null,
    });
    await preloadImageLocals(rows.map(r => r.image_local));
    return {
      parts: rows.map(partAsResponse),
      ...keysetDetail(keyset, rows, size, order, total),
      source: 'summary',
      page_size: size,
    };
  } catch (e) {
    // A fallback, not an error: as with staleness, the live query takes over (outside a transaction;
    // inside one a database error has spoiled it and propagates).
    checkFallbackInTransaction('parts:summary', e);
    reportError('parts:summary', e);
    return null;
  }
}

/** The check for parts without a BrickLink number scans the whole stock: per scope at most every
 * few minutes, not on every page of the list. */
const BL_CHECK_MS = 5 * 60_000;
function blCheckDue(k: PartsContext, uids: number[]): boolean {
  const seen = k.compartments.slot('blCheck', () => new Map<string, number>());
  const key = uids.join(','),
    now = k.clock.now();
  if (now - (seen.get(key) ?? -Infinity) < BL_CHECK_MS) return false;
  if (seen.size >= 1000) seen.clear();
  seen.set(key, now);
  return true;
}

/** The list in one transaction; the fallback source and the BrickLink reload go to the network and run
 * after its COMMIT, so they hold no connection. */
export async function partsQuery(k: PartsContext, userIdChoice: Viewer | Scope, query: Record<string, unknown> = {}) {
  const read = await readTogether(k, t => readParts(t, userIdChoice, query));
  // Missing BrickLink numbers are fetched in the background; an empty bl_id means "already checked".
  if (read.unseenBlNumbers && !k.db.inTransaction())
    setImmediate(() => {
      k.catalogSync.reloadBlNumbers().catch((e: unknown) => reportError('parts:bl-numbers-refresh', e));
    });
  // An empty list after the fallback source fails is not "the set has no parts".
  if (read.fallbackFor) {
    const degradations = new Degradations();
    const fallback = await partsFallbackSource(k, read.fallbackFor, degradations);
    return fallback ?? { ...read.result, ...degradations.detail() };
  }
  return read.result;
}

async function readParts(k: PartsContext, userIdChoice: Viewer | Scope, query: Record<string, unknown>) {
  const userId = await k.household.scopeFrom(userIdChoice);
  const uids = asIds(userId);
  const filter = partsFilter(query);
  const page = query.page ?? 1;
  // The sets per part are only needed by the detail view; they cost time and payload.
  const withSets = query.with_sets === '1' || query.with_sets === true;
  const keyset = keysetRequest(query.cursor, repo.PARTS_KEY_LENGTH, query.with_total);
  const order = repo.partsOrder(query.order);
  // Before the rows: what commits while they are read comes again with the first call for changes.
  const changes =
    query.changes === '1' || query.changes === true ? { changes_cursor: await changesCursor(k, uids) } : {};
  // Live with a set or storage filter: the summary only knows storage in
  // aggregate, and the filter makes the quantity small anyway.
  if (filter.withoutManual && !filter.set_number && !filter.storage) {
    const summary = await tryPartsSummary(k, uids, { ...query, page, withSets }, keyset);
    if (summary) return { result: { ...summary, ...changes }, unseenBlNumbers: false, fallbackFor: null };
  }
  const size = resolvedPageSize(query.page_size, !!filter.set_number);
  const offset = (Math.max(1, parseInt(String(page), 10) || 1) - 1) * size;
  const { total, rows } = await k.partsList.pageLive(uids, filter, {
    size,
    offset,
    withSets: withSets,
    order,
    after: keyset?.after ?? null,
    count: keyset?.knownTotal == null,
  });
  const used =
    filter.withoutManual || !rows.length
      ? []
      : await k.partsList.usedManualParts(uids, {
          numbers: rows.map(r => r.part_number),
          colors: rows.map(r => r.color_id),
        });
  // One "used" acquisition makes the part used; without one, 'N'.
  await preloadImageLocals(rows.map(r => r.image_local));
  const usedKeys = new Set(used.map(r => `${r.pid}|${r.color_id}`));
  const parts = rows.map(p => ({
    ...partAsResponse(p),
    total_quantity: p.total_quantity,
    condition: usedKeys.has(`${p.part_number}|${p.color_id}`) ? 'U' : 'N',
    image_url: p.image_url || null,
  }));
  const unseenBlNumbers = !guestReading() && blCheckDue(k, uids) && (await k.partsList.hasUnseenBlNumber(uids));
  return {
    result: { parts, ...keysetDetail(keyset, rows, size, order, total), source: 'db', page_size: size, ...changes },
    unseenBlNumbers,
    fallbackFor: !parts.length && query.set_number ? String(query.set_number) : null,
  };
}

/** The category from the own catalog, else from rb_parts: Rebrickable's set-parts
 * response usually has none, the list would otherwise consist of "Unknown". */
export async function partCategoriesQuery(k: PartsContext, userIdChoice: Viewer | Scope) {
  const userId = await k.household.scopeFrom(userIdChoice);
  const uids = asIds(userId);
  return k.partsList.categories(uids, await summaryFresh(k, uids, { strict: true }));
}

export async function partStatsQuery(k: PartsContext, userIdChoice: Viewer | Scope) {
  const userId = await k.household.scopeFrom(userIdChoice);
  const uids = asIds(userId);
  // From the summary only when it's fresh: the webapp and the app show the same numbers.
  if (await summaryFresh(k, uids, { strict: true })) {
    const r = await k.partsList.stats(uids, true);
    if (r) return r;
  }
  return (
    (await k.partsList.stats(uids, false)) ?? {
      unique_parts: 0,
      unique_colors: 0,
      total_parts: 0,
      manual_parts: 0,
    }
  );
}

/** Reads only: the catalog sync is the one writer (csvSync loadBlColors). Before its first run
 * the map is empty and `source` says so; the client then leaves the BrickLink color open. */
export async function blColorMapQuery(k: PartsContext) {
  const map: Record<string, number> = {};
  for (const [id, blId] of await k.bricklink.blColorChart()) map[id] = blId;
  return { map, source: Object.keys(map).length ? 'db' : 'empty' };
}

/** Without page_size the list stops here, so no answer holds an unbounded inventory. The Android app asks this way
 * and takes what comes for the whole stock: the limit lies far above what a person records one by one,
 * not where an answer gets uncomfortable. */
const MANUAL_UNPAGED_LIMIT = 50_000;

type ManualPartsRequest = Omit<repo.ManualPartsFilter, 'exact'> & PageRequest;

/** One page of the manual parts, over one connection; purchases and prices are read for its rows only.
 * @param viewerId whose settings (currency) apply; `userIdChoice` says whose data is read. */
export function manualPartsPage(
  k: PartsContext,
  userIdChoice: Viewer | Scope,
  viewerId: number,
  { page, page_size, ...filter }: ManualPartsRequest,
  degradations = new Degradations(),
) {
  return readTogether(k, async t => {
    const uids = asIds(await t.household.scopeFrom(userIdChoice));
    const size = page_size ? clampPageSize(page_size, 60) : MANUAL_UNPAGED_LIMIT;
    const no = page_size ? Math.max(1, page ?? 1) : 1;
    const offset = (no - 1) * size;
    const entries = await enrichedManualParts(t, uids, viewerId, filter, { size, offset }, degradations);
    // A first page that is not full is the whole list and needs no count.
    const whole = offset === 0 && entries.length < size;
    const total = whole ? entries.length : await t.partsList.manualPartsCount(uids, filter);
    return { entries, total, page: no, page_size: page_size ? size : entries.length };
  });
}

/** The one manual part of an account, as the list shows it. */
export async function manualPartRow(
  k: PartsContext,
  owner: number,
  viewerId: number,
  exact: { partNumber: string; colorId: number },
) {
  return (await enrichedManualParts(k, [owner], viewerId, { exact }, { size: 1, offset: 0 }, new Degradations()))[0];
}

async function enrichedManualParts(
  k: PartsContext,
  uids: number[],
  viewerId: number,
  filter: repo.ManualPartsFilter,
  page: { size: number; offset: number },
  degradations: Degradations,
) {
  const rows = await k.partsList.manualParts(uids, filter, page);
  const withState = await k.inventory.setManualCondition(uids, rows, 'part');
  // One query for the whole list; the app reads `avg_price` in the detail view. Without
  // prices the list stays usable; `ab` collects why for `degraded`.
  const prices = await degradations.orElse(
    'market-price',
    k.finances.marketPricesFromCacheForParts(withState, viewerId),
    new Map<string, number>(),
  );
  const withPrice = withState.map(t => ({ ...t, avg_price: prices.get(`${t.part_number}|${t.color_id}`) ?? null }));
  return k.household.attachOwners(uids, withPrice);
}

// Fills the "Have" column from the stock.
const MAX_OWNED_PARTS = 5000;

/** Duplicate keys drop out: a list spanning several sets would otherwise ask for the same part
 * multiple times. */
function distinctParts(
  parts: Array<{ part_number?: string | number | undefined; color_id?: number | string | null | undefined }>,
) {
  const seen = new Set<string>();
  const nums: string[] = [];
  const colors: number[] = [];
  for (const t of parts || []) {
    const num = String(t?.part_number ?? '').trim();
    if (!num) continue;
    const color = colorId(t?.color_id);
    const key = `${num}|${color}`;
    if (seen.has(key)) continue;
    seen.add(key);
    nums.push(num);
    colors.push(color);
    if (nums.length >= MAX_OWNED_PARTS) break;
  }
  return { nums, colors };
}

export async function ownedQuantitiesQuery(
  k: PartsContext,
  scopeChoice: Viewer | ScopeInput,
  parts: Array<{ part_number?: string | number | undefined; color_id?: number | string | null | undefined }>,
): Promise<Record<string, { total: number; loose: number }>> {
  const uids = await k.household.scopeFrom(scopeChoice);
  const { nums, colors } = distinctParts(parts);
  if (!nums.length) return {};

  // Spare parts count TOO: they sit in the box and can be used
  // — "owned", not "needed" like on the shortage page.
  const out: Record<string, { total: number; loose: number }> = {};
  for (const r of await k.partsList.ownedParts(uids, nums, colors))
    out[`${r.part_number}|${r.color_id}`] = { total: Number(r.total) || 0, loose: Number(r.loose) || 0 };
  // Minifigs count too: a parts list also names a set's figures.
  for (const r of await k.partsList.ownedMinifigs(uids, nums)) {
    const key = `${r.part_number}|0`;
    if (out[key]) continue;
    out[key] = { total: Number(r.total) || 0, loose: Number(r.loose) || 0 };
  }
  return out;
}
