import { forSet, mergeInstructions } from '../catalog';
import { NO_TILE } from '../finances';
import { resolveImageLocal } from '../images';
import { reportError } from '../infra/error';
import * as repo from './repository/sets';
import { asIds, type Viewer, type ScopeInput as Scope } from '../household';
import { clampPageSize, conditionFromAcquisitions, conditionsFromAcquisitions } from '../inventory';

// Read queries; condition from the acquisitions.

import type { Query } from '../contract';
import { attempts } from '../infra/result';
import type { SetsContext } from './context';

/** Filtering and sorting on the server, so that they work together with page-wise
 * loading. Without page_size everything — that is how the Android app calls. */
export async function readSets(sk: SetsContext, userIdChoice: Viewer | Scope, query: Query<'GET /api/v2/sets'> = {}) {
  const userId = await sk.household.scopeFrom(userIdChoice);
  // asIds(), so that older callers with a bare ID keep working.
  const uids = asIds(userId);
  // The column list is in the repository; the response only carries what the
  // clients read.
  const { search, theme, sort, page = 1, page_size = null } = query;
  const size = page_size ? clampPageSize(page_size, 60) : null;
  const { sets, countRow, themeRows } = await repo.setList(sk.db, uids, {
    search,
    theme,
    sort,
    storage: query.storage,
    page: size ? { size: size, offset: (Math.max(1, parseInt(String(page), 10) || 1) - 1) * size } : null,
    themes: !!page_size && parseInt(String(page), 10) <= 1,
  });

  // Instructions only for the sets of THIS page; without sets both queries are dropped.
  const pageSetNumbers = sets.map(r => r.set_number);
  const [sharedInstrs, userInstrs] = pageSetNumbers.length
    ? await Promise.all([
        repo.sharedInstructions(sk.db, pageSetNumbers, uids),
        repo.ownInstructions(sk.db, uids, pageSetNumbers),
      ])
    : [[], []];

  const sharedBySet = new Map();
  for (const i of sharedInstrs) {
    if (!sharedBySet.has(i.set_number)) sharedBySet.set(i.set_number, []);
    sharedBySet.get(i.set_number).push(i);
  }
  const userBySet = new Map();
  for (const i of userInstrs) {
    if (!userBySet.has(i.set_number)) userBySet.set(i.set_number, []);
    userBySet.get(i.set_number).push(i);
  }
  // The tile's amounts come computed from finances, so that no client multiplies money.
  const viewer = typeof userIdChoice === 'object' && 'user' in userIdChoice ? userIdChoice.user : (uids[0] ?? 0);
  const tiles = await sk.finances.setTiles(viewer, uids, pageSetNumbers);
  const mapped = sets.map(s => ({
    ...s,
    ...(tiles.get(s.set_number) ?? NO_TILE),
    purchase_total: s.purchase_total != null ? Number(s.purchase_total) : null,
    // One used acquisition makes the set used (conditionFromAcquisitions).
    condition: conditionFromAcquisitions(s.acq_count, s.used_count),
    conditions: conditionsFromAcquisitions(s.acq_count, s.used_count),
    avg_purchase_price: s.avg_purchase_price != null ? parseFloat(s.avg_purchase_price) : null,
    image_local: resolveImageLocal(s.image_local),
    // Owners only in the household — in a single account "belongs to me" would only be noise.
    // Always there, even empty: array_agg returns NULL if the FILTER excludes everything.
    ...(uids.length > 1 ? { owner_ids: (s.owner_ids || []).map(n => parseInt(String(n), 10)) } : {}),
    instructions: mergeInstructions(sharedBySet.get(s.set_number) || [], userBySet.get(s.set_number) || []),
  }));

  // One query for the whole page instead of one per row.
  const withOwners = await sk.household.attachOwners(uids, mapped);

  // With a total count for infinite scroll; without pagination total is the length.
  return {
    sets: withOwners,
    total: countRow ? countRow.c : mapped.length,
    ...(themeRows ? { themes: themeRows.map(r => r.theme) } : {}),
  };
}

// One used acquisition makes the set used; the rule lives only here.
export async function conditionAggregate(sk: SetsContext, userId: Scope, setNumber: string) {
  const uids = asIds(userId);
  const acq = await repo.setEntryMetrics(sk.db, uids, setNumber);
  const acqCount = Number(acq?.acq_count) || 0;
  const usedCount = Number(acq?.used_count) || 0;
  return {
    condition: conditionFromAcquisitions(acqCount, usedCount),
    // The same fields as readSets(sk): the tile is updated after saving without
    // reloading and would otherwise lose the second badge.
    conditions: conditionsFromAcquisitions(acqCount, usedCount),
    acq_count: acqCount,
    used_count: usedCount,
    max_purchase_price: acq?.max_purchase_price ?? null,
    avg_purchase_price: acq?.avg_purchase_price != null ? parseFloat(acq.avg_purchase_price) : null,
    purchase_total: acq?.purchase_total != null ? Number(acq.purchase_total) : null,
  };
}

/** So that the write endpoints update the tile without reloading. */
export async function withSetAggregate<T extends object>(
  sk: SetsContext,
  userId: Scope,
  setNumber: string,
  payload: T,
) {
  const uids = asIds(userId);
  const agg = await attempts('sets-handler:zustandsAggregat', conditionAggregate(sk, uids, setNumber));
  return agg.ok ? { ...payload, set: { set_number: setNumber, ...agg.value } } : payload;
}

export async function readSet(sk: SetsContext, userIdChoice: Viewer | Scope, setNumber: string) {
  const userId = await sk.household.scopeFrom(userIdChoice);
  const uids = asIds(userId);
  const [set, shared, uploaded] = await Promise.all([
    // The own row wins for condition and purchase price; the QUANTITY is the sum
    // over the scope.
    repo.setDetailRow(sk.db, uids, setNumber, uids[0]),
    sk.catalog.instructionsToSet(setNumber),
    repo.ownInstructionsOfSets(sk.db, uids, setNumber),
  ]);
  if (!set) return null;
  // The same fields as readSets(sk), so that a client can overwrite the tile with the
  // detail.
  const agg = await conditionAggregate(sk, uids, setNumber);
  const viewer = typeof userIdChoice === 'object' && 'user' in userIdChoice ? userIdChoice.user : (uids[0] ?? 0);
  const tile = (await sk.finances.setTiles(viewer, uids, [setNumber])).get(setNumber) ?? NO_TILE;
  // The purchase addresses from the server: one address in four places would be four truths.
  const [bricklink, priceComparison] = await Promise.all([
    sk.catalog.resolveBlLink(setNumber).catch((e: unknown) => {
      reportError('setdetail:bricklink', e);
      return null;
    }),
    Promise.resolve(forSet(setNumber, set.name)),
  ]);
  const { owner_ids, ...withoutIds } = set;
  const [withOwners] = await sk.household.attachOwners(uids, [
    uids.length > 1 ? { ...withoutIds, owner_ids } : withoutIds,
  ]);
  return {
    ...withOwners,
    ...agg,
    ...tile,
    bricklink,
    price_comparison_url: priceComparison,
    image_local: resolveImageLocal(set.image_local),
    instructions: mergeInstructions(shared, uploaded),
    instructions_fetch: shared.length ? null : await sk.catalog.instructionFetchState(setNumber),
  };
}
