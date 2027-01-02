import { forSet } from '../catalog';
import { mergeInstructions } from '../instructions';
import { NO_TILE } from '../finances';
import { preloadImageLocals, resolveImageLocal } from '../images';
import * as repo from './repository/sets';
import { asIds, type Viewer, type ScopeInput as Scope } from '../household';
import { clampPageSize, conditionFromAcquisitions, conditionsFromAcquisitions } from '../inventory';
import { changeHorizon } from '../inventory/readPort';
import { readTogether } from '../infra/area';
import { keysetRequest, nextCursor, type KeysetRequest } from '../infra/keyset';
import { failDomain } from '../infra/errorTexts';
import { changesCursorOf } from '../infra/changeCursor';

// Read queries; condition from the acquisitions.

import type { Query } from '../contract';
import { attempt } from '../infra/result';
import type { SetsContext } from './context';

type TileValue = typeof NO_TILE;
type ValueSort = { column: 'tile_value_total' | 'tile_pnl_pct'; descending: boolean };

/** Sorts by what finances compute per set (market value, development). The valuation has one path
 * (finances/setValue.ts); the finances keep its result per scope (setValuation()), so the database sorts
 * and pages by it. Sets without a value come last. */
const VALUE_SORTS: Record<string, ValueSort> = {
  value_desc: { column: 'tile_value_total', descending: true },
  value_asc: { column: 'tile_value_total', descending: false },
  pnl_desc: { column: 'tile_pnl_pct', descending: true },
  pnl_asc: { column: 'tile_pnl_pct', descending: false },
};

const valueSortOf = (sort: unknown): ValueSort | null =>
  typeof sort === 'string' && Object.hasOwn(VALUE_SORTS, sort) ? VALUE_SORTS[sort]! : null;

/** The in-memory order where no stored valuation is at hand: the same order as the SQL one. */
function byValue<T>(rows: T[], tileOf: (r: T) => TileValue, sort: ValueSort) {
  const keyed = rows.map((r, i) => ({ r, i, v: tileOf(r)[sort.column] }));
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1;
    return (sort.descending ? b.v - a.v : a.v - b.v) || a.i - b.i;
  });
  return keyed.map(k => k.r);
}

type PageCut = { size: number; offset: number };
type ListedRow = Awaited<ReturnType<typeof repo.setList>>['sets'][number];
type ValuedRow = ListedRow & TileValue & { sort_value: number | null; value_missing: number };

/** Without page_size (older apps) a list stops here: a response must not hold an unbounded inventory.
 * Far above any real collection, so those apps still get everything.
 * @internal only tests read it */
export const SET_UNPAGED_LIMIT = 5000;

/** A value sort over the stored valuation: ORDER BY and keyset in SQL, the page's tiles come along. */
async function valueSortedPage(
  k: SetsContext,
  uids: number[],
  viewer: number,
  query: Query<'GET /api/v2/sets'>,
  sort: ValueSort,
  page: { cut: PageCut; paged: boolean; themes: boolean; keyset: KeysetRequest | null },
) {
  const filter = { search: query.search, theme: query.theme, storage: query.storage };
  const valuation = await k.finances.setValuation(viewer, uids);
  if (!valuation.key) return valueSortedInMemory(k, uids, filter, sort, page, valuation.tiles);
  const listed = await repo.setList(k.db, uids, {
    ...filter,
    page: page.cut,
    after: page.keyset?.after ?? null,
    count: page.paged && page.keyset?.knownTotal == null,
    themes: page.themes,
    value: { ...valuation.key, ...sort },
  });
  const rows = listed.sets as ValuedRow[];
  const countRow =
    !page.paged && rows.length >= page.cut.size ? await repo.setCount(k.db, uids, filter) : listed.countRow;
  const keys = new Map(rows.map(r => [r.set_number, repo.valueSortKey(r)]));
  return {
    sets: rows.map(
      ({
        sort_value: _v,
        value_missing: _m,
        tile_price: _p,
        tile_pnl_pct: _q,
        tile_source: _s,
        tile_value_total: _t,
        ...r
      }) => r,
    ),
    countRow,
    themeRows: listed.themeRows,
    tiles: new Map<string, TileValue>(
      rows.map(r => [
        r.set_number,
        {
          tile_price: r.tile_price,
          tile_pnl_pct: r.tile_pnl_pct,
          tile_source: r.tile_source,
          tile_value_total: r.tile_value_total,
        },
      ]),
    ),
    keyOf: (r: ListedRow) => keys.get(r.set_number) ?? repo.setSortKey(r),
  };
}

/** Where the valuation cannot be stored (a share's guest, another request building it): every filtered
 * set is valued in memory, the page is cut from that order and only its rows are read. */
async function valueSortedInMemory(
  k: SetsContext,
  uids: number[],
  filter: { search: unknown; theme: unknown; storage: unknown },
  sort: ValueSort,
  page: { cut: PageCut; themes: boolean; keyset: KeysetRequest | null },
  tiles: Map<string, TileValue>,
) {
  const numbers = (await repo.filteredSetNumbers(k.db, uids, filter)).map(r => r.set_number);
  const ordered = byValue(numbers, n => tiles.get(n) ?? NO_TILE, sort);
  const after = page.keyset?.after;
  const from = after ? ordered.indexOf(String(after[after.length - 1])) + 1 || ordered.length : page.cut.offset;
  const cut = ordered.slice(from, from + page.cut.size);
  const listed = await repo.setList(k.db, uids, { ...filter, only: cut, page: null, themes: page.themes });
  const rowOf = new Map(listed.sets.map(r => [r.set_number, r]));
  const tileOf = (n: string) => tiles.get(n) ?? NO_TILE;
  return {
    sets: cut.flatMap(n => rowOf.get(n) ?? []),
    countRow: { c: ordered.length },
    themeRows: listed.themeRows,
    tiles,
    keyOf: (r: ListedRow) => {
      const v = tileOf(r.set_number)[sort.column];
      return [v === null ? 1 : 0, v, r.added_key, r.set_number];
    },
  };
}

/** The page of set rows with their tiles; with a keyset it continues after the cursor's row. */
async function setPage(
  k: SetsContext,
  uids: number[],
  viewer: number,
  query: Query<'GET /api/v2/sets'>,
  pageCut: PageCut,
  paged: boolean,
  keyset: KeysetRequest | null,
) {
  const { search, theme, sort, page = 1 } = query;
  const valueSort = valueSortOf(sort);
  const themes = paged && parseInt(String(page), 10) <= 1 && !keyset?.after;
  if (valueSort) return valueSortedPage(k, uids, viewer, query, valueSort, { cut: pageCut, paged, themes, keyset });
  const filter = { search, theme, sort, storage: query.storage };
  const listed = await repo.setList(k.db, uids, {
    ...filter,
    page: pageCut,
    after: keyset?.after ?? null,
    count: paged && keyset?.knownTotal == null,
    themes,
  });
  // An unpaged list counts only when it reached the limit: then the total says what was cut.
  const countRow =
    !paged && listed.sets.length >= pageCut.size ? await repo.setCount(k.db, uids, filter) : listed.countRow;
  return { ...listed, countRow, tiles: null, keyOf: repo.setSortKey };
}

/** Keyset pages (cursor) in the order of the added date and of the value sorts; a deep page then costs as
 * much as the first. Other sorts page with `page`. */
function keysetOf(query: Query<'GET /api/v2/sets'>): KeysetRequest | null {
  const byValue = !!valueSortOf(query.sort);
  const keyset = keysetRequest(query.cursor, byValue ? repo.VALUE_KEY_LENGTH : repo.SET_KEY_LENGTH, query.with_total);
  if (keyset && !byValue && !repo.setKeyColumns(query.sort)) failDomain('invalid', 'cursor_invalid');
  return keyset;
}

/** Whose currency the tiles take: the viewer, else the scope's first account. */
export function viewerOf(userIdChoice: Viewer | Scope, uids: number[]): number {
  return typeof userIdChoice === 'object' && 'user' in userIdChoice ? userIdChoice.user : (uids[0] ?? 0);
}

function bySetNumber<R extends { set_number: string }>(rows: R[]): Map<string, R[]> {
  const groups = new Map<string, R[]>();
  for (const r of rows) {
    const group = groups.get(r.set_number);
    if (group) group.push(r);
    else groups.set(r.set_number, [r]);
  }
  return groups;
}

/** The listed rows as the response carries them: tiles, condition, instructions and owners. The list and its
 * changes (changes/) both answer through here, so a changed row equals the row of the list. */
export async function setResponses(
  k: SetsContext,
  uids: number[],
  viewer: number,
  sets: ListedRow[],
  valued: Map<string, TileValue> | null,
) {
  // Instructions only for the sets of THIS page; without sets both queries are dropped.
  const pageSetNumbers = sets.map(r => r.set_number);
  const [sharedInstrs, userInstrs] = pageSetNumbers.length
    ? await Promise.all([
        repo.sharedInstructions(k.db, pageSetNumbers, uids),
        repo.ownInstructions(k.db, uids, pageSetNumbers),
      ])
    : [[], []];

  const sharedBySet = bySetNumber(sharedInstrs);
  const ownBySet = bySetNumber(userInstrs);
  const tiles = valued ?? (await k.finances.setTiles(viewer, uids, pageSetNumbers));
  await preloadImageLocals(sets.map(s => s.image_local));
  const mapped = sets.map(({ added_key: _key, owner_ids, ...s }) => ({
    ...s,
    ...(tiles.get(s.set_number) ?? NO_TILE),
    purchase_total: s.purchase_total,
    // One used acquisition makes the set used (conditionFromAcquisitions).
    condition: conditionFromAcquisitions(s.acq_count, s.used_count),
    conditions: conditionsFromAcquisitions(s.acq_count, s.used_count),
    avg_purchase_price: s.avg_purchase_price,
    image_local: resolveImageLocal(s.image_local),
    // Owners only in the household — in a single account "belongs to me" would only be noise.
    // Always there, even empty: array_agg returns NULL if the FILTER excludes everything.
    ...(uids.length > 1 ? { owner_ids: owner_ids ?? [] } : {}),
    instructions: mergeInstructions(sharedBySet.get(s.set_number) || [], ownBySet.get(s.set_number) || []),
  }));

  // One query for the whole page instead of one per row.
  return k.household.attachOwners(uids, mapped);
}

/** Filtering and sorting on the server, so that they work together with page-wise
 * loading. Without page_size up to SET_UNPAGED_LIMIT — that is how older Android apps call. */
export function readSets(k: SetsContext, userIdChoice: Viewer | Scope, query: Query<'GET /api/v2/sets'> = {}) {
  return readTogether(k, t => readSetsIn(t, userIdChoice, query));
}

async function readSetsIn(k: SetsContext, userIdChoice: Viewer | Scope, query: Query<'GET /api/v2/sets'>) {
  const userId = await k.household.scopeFrom(userIdChoice);
  // asIds(), so that older callers with a bare ID keep working.
  const uids = asIds(userId);
  // The column list is in the repository; the response only carries what the
  // clients read.
  const { page = 1, page_size = null } = query;
  const size = page_size ? clampPageSize(page_size, 60) : null;
  const pageCut = size
    ? { size: size, offset: (Math.max(1, parseInt(String(page), 10) || 1) - 1) * size }
    : { size: SET_UNPAGED_LIMIT, offset: 0 };
  // The tile's amounts come computed from finances, so that no client multiplies money.
  const viewer = viewerOf(userIdChoice, uids);
  const keyset = keysetOf(query);
  // Before the rows: what commits while they are read comes again with the first call for changes.
  const changes = query.changes ? { changes_cursor: changesCursorOf(await changeHorizon(k.db), uids) } : {};
  const listedPage = await setPage(k, uids, viewer, query, pageCut, !!size, keyset);
  const { sets, countRow, themeRows, tiles: valued } = listedPage;

  const withOwners = await setResponses(k, uids, viewer, sets, valued);

  // With a total count for infinite scroll; without pagination total is the length unless the limit cut it.
  const total = countRow ? countRow.c : (keyset?.knownTotal ?? withOwners.length);
  return {
    sets: withOwners,
    total,
    ...(themeRows ? { themes: themeRows.map(r => r.theme) } : {}),
    ...(keyset ? { next_cursor: nextCursor(sets, pageCut.size, total, listedPage.keyOf) } : {}),
    ...changes,
  };
}

// One used acquisition makes the set used; the rule lives only here.
/** @internal only tests read it */
export async function conditionAggregate(k: SetsContext, userId: Scope, setNumber: string) {
  const uids = asIds(userId);
  const acq = await repo.setEntryMetrics(k.db, uids, setNumber);
  const acqCount = acq?.acq_count ?? 0;
  const usedCount = acq?.used_count ?? 0;
  return {
    condition: conditionFromAcquisitions(acqCount, usedCount),
    // The same fields as readSets(): the tile is updated after saving without
    // reloading and would otherwise lose the second badge.
    conditions: conditionsFromAcquisitions(acqCount, usedCount),
    acq_count: acqCount,
    used_count: usedCount,
    max_purchase_price: acq?.max_purchase_price ?? null,
    avg_purchase_price: acq?.avg_purchase_price ?? null,
    purchase_total: acq?.purchase_total ?? null,
  };
}

/** So that the write endpoints update the tile without reloading. */
export async function withSetAggregate<T extends object>(k: SetsContext, userId: Scope, setNumber: string, payload: T) {
  const uids = asIds(userId);
  const agg = await attempt('sets-handler:zustandsAggregat', conditionAggregate(k, uids, setNumber));
  return agg.ok ? { ...payload, set: { set_number: setNumber, ...agg.value } } : payload;
}

/** The set's detail, read over one connection like the lists. */
export function readSet(k: SetsContext, userIdChoice: Viewer | Scope, setNumber: string) {
  return readTogether(k, t => readSetIn(t, userIdChoice, setNumber));
}

async function readSetIn(k: SetsContext, userIdChoice: Viewer | Scope, setNumber: string) {
  const userId = await k.household.scopeFrom(userIdChoice);
  const uids = asIds(userId);
  const viewer = viewerOf(userIdChoice, uids);
  const [row, shared, uploaded, missing] = await Promise.all([
    // The own row wins for condition and purchase price; the QUANTITY is the sum
    // over the scope.
    repo.setDetailRow(k.db, uids, setNumber, uids[0]),
    k.instructions.instructionsOfSet(setNumber),
    repo.ownInstructionsForSet(k.db, uids, setNumber),
    // Over the whole household whatever the account filter says: the list behind the count opens like that.
    k.household.scopeIds(viewer).then(all => k.inventory.missingParts.missingTotal(all, viewer, setNumber)),
  ]);
  if (!row) return null;
  // The same fields as readSets(), so that a client can overwrite the tile with the
  // detail.
  const agg = await conditionAggregate(k, uids, setNumber);
  const tile = (await k.finances.setTiles(viewer, uids, [setNumber])).get(setNumber) ?? NO_TILE;
  const bricklink = await k.bricklink.resolveBlLink(setNumber);
  const { owner_ids, ...withoutIds } = row;
  const [set] = await k.household.attachOwners(uids, [
    uids.length > 1 ? { ...withoutIds, owner_ids: owner_ids ?? [] } : withoutIds,
  ]);
  await preloadImageLocals([row.image_local]);
  return {
    ...(set ?? withoutIds),
    ...agg,
    ...tile,
    // The purchase addresses from the server: one address in four places would be four truths.
    bricklink,
    price_comparison_url: forSet(setNumber, row.name),
    missing_parts: missing,
    image_local: resolveImageLocal(row.image_local),
    instructions: mergeInstructions(shared, uploaded),
  };
}

/** One held set as the list shows it, or null. Asked by its exact number: the list's search also matches parts of a
 * number, a name or a year and ends with the page, so among many hits the set itself could be missing. */
export function readListedSet(k: SetsContext, userIdChoice: Viewer | Scope, setNumber: string) {
  return readTogether(k, async t => {
    const uids = asIds(await t.household.scopeFrom(userIdChoice));
    const { sets } = await repo.setList(t.db, uids, { only: [setNumber], page: null, themes: false });
    return (await setResponses(t, uids, viewerOf(userIdChoice, uids), sets, null))[0] ?? null;
  });
}
