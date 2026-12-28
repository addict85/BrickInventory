import { preloadImageLocals, resolveImageLocal } from '../images';
import { asIds, type Viewer } from '../household';
import { clampPageSize, conditionFromAcquisitions, conditionsFromAcquisitions } from '../inventory';
import { changeHorizon } from '../inventory/readPort';
import { withVersion } from '../contract/setNumber';
import { Degradations } from '../infra/result';
import { changesCursorOf } from '../infra/changeCursor';
import { keysetRequest, nextCursor } from '../infra/keyset';
import { FIG_KEY_LENGTH, figSortKey } from './repository/minifigsShape';
import type { MinifigsContext } from './context';

// Read queries for minifigs.

/** Without page_size (that is how the Android app calls) a list stops here: far above any real collection,
 * but a response must not hold an unbounded inventory. */
const FIG_UNPAGED_LIMIT = 5000;

type MinifigsQuery = {
  search?: string | undefined;
  source?: string | undefined;
  set_number?: string | undefined;
  page?: number | undefined;
  page_size?: number | null | undefined;
  cursor?: string | undefined;
  with_total?: boolean | undefined;
  /** Also answer `changes_cursor`, where GET /minifigs/changes continues. */
  changes?: boolean | undefined;
};

function figFilter(search: string | undefined, source: string | undefined, setNumber: string | undefined) {
  return {
    search: search ?? null,
    source: source ?? null,
    setNumber: setNumber ? withVersion(setNumber) : null,
  };
}

const figPage = (size: number | null, page: number | null | undefined) =>
  size
    ? { size: size, offset: (Math.max(1, page || 1) - 1) * size }
    : { size: FIG_UNPAGED_LIMIT, offset: 0, whole: true };

export async function readMinifigs(
  k: MinifigsContext,
  userIdChoice: Viewer | number | number[],
  { search, source, set_number, page = 1, page_size = null, cursor, with_total, changes }: MinifigsQuery = {},
) {
  const userId = await k.household.scopeFrom(userIdChoice);
  // asIds(), so older callers with a bare ID keep working.
  const uids = asIds(userId);
  // Before the rows: what commits while they are read comes again with the first call for changes.
  const changesCursor = changes ? { changes_cursor: changesCursorOf(await changeHorizon(k.db), uids) } : {};
  const keyset = keysetRequest(cursor, FIG_KEY_LENGTH, with_total);
  // A cursor without page_size still pages: otherwise its next page would be the whole rest.
  const size = page_size || keyset ? clampPageSize(page_size ?? 60, 60) : null;
  const filter = figFilter(search, source, set_number);
  const listed = await k.minifigsList.groupedMinifigs(uids, {
    ...filter,
    page: figPage(size, page),
    count: !!size && keyset?.knownTotal == null,
    after: keyset?.after ?? null,
  });
  const { figs } = listed;
  // Unpaged, the count runs only when the limit cut the list: the total then says how much is missing.
  const figCount =
    !size && figs.length >= FIG_UNPAGED_LIMIT
      ? (await k.minifigsList.groupedMinifigs(uids, { ...filter, page: { size: 0, offset: 0 } })).figCount
      : listed.figCount;
  const mappedFigs = await figResponses(k, uids, figs);

  // With a total count for infinite scroll, as with readSets.
  const total = figCount ? figCount.c : (keyset?.knownTotal ?? mappedFigs.length);
  return {
    figs: mappedFigs,
    total,
    ...(keyset && size ? { next_cursor: nextCursor(figs, size, total, figSortKey) } : {}),
    ...changesCursor,
  };
}

type GroupRow = Awaited<ReturnType<MinifigsContext['minifigsList']['groupedMinifigs']>>['figs'][number];

/** The grouped rows as the response carries them: condition, image and owners. The list and its changes
 * (changes.ts) both answer through here, so a changed row equals the row of the list. */
export async function figResponses(k: MinifigsContext, uids: number[], figs: GroupRow[]) {
  // One "used" acquisition is enough for the minifig to count as used.
  const usedFigRows = await k.minifigsList.conditionCountsOfManualMinifigs(uids);
  const conditionByMinifig = new Map<string, { acq_count: number; used_count: number }>(
    usedFigRows.map(r => [r.fkey, r] as [string, { acq_count: number; used_count: number }]),
  );

  await preloadImageLocals(figs.map(f => f.image_local));
  const condition = (f: { fig_number: unknown }) => conditionByMinifig.get(String(f.fig_number).trim().toLowerCase());
  const mappedFigs = figs.map(({ owner_ids, fig_key: _key, ...f }) => ({
    ...f,
    // owner_ids only in a household: in a single account "mine" would be noise.
    ...(uids.length > 1 ? { owner_ids: (owner_ids || []).map((n: unknown) => parseInt(String(n), 10)) } : {}),
    image_local: resolveImageLocal(f.image_local),
    // 'N' without an acquisition.
    condition: conditionFromAcquisitions(condition(f)?.acq_count, condition(f)?.used_count),
    conditions: conditionsFromAcquisitions(condition(f)?.acq_count, condition(f)?.used_count),
  }));
  return k.household.attachOwners(uids, mappedFigs);
}

// One count for the webapp and the app, so both show the same number for the same figures.
export async function computeMinifigStats(k: MinifigsContext, userIdChoice: Viewer | number | number[]) {
  const userId = await k.household.scopeFrom(userIdChoice);
  const uids = asIds(userId);
  const row = await k.minifigsList.minifigStats(uids);
  return {
    types: row?.types ?? 0,
    total_quantity: row?.total_quantity ?? 0,
    manual: row?.manual ?? 0,
    // Old name of the webapp response, so the tile doesn't depend on the rename.
    // compat: minifig-stats-unique-figs
    unique_figs: row?.types ?? 0,
  };
}

/** @param viewerId whose settings apply (currency); `userId` says whose data. */
export async function readManualMinifigs(
  k: MinifigsContext,
  userIdChoice: Viewer | number | number[],
  viewerId: number,
  {
    page = 1,
    page_size = null,
    search = null,
    figNumber = null,
  }: { page?: number; page_size?: number | null; search?: string | null; figNumber?: string | null } = {},
  degradations = new Degradations(),
) {
  const userId = await k.household.scopeFrom(userIdChoice);
  const uids = asIds(userId);
  const size = page_size ? clampPageSize(page_size, 60) : null;
  const figs = await k.minifigsList.manualMinifigsList(
    uids,
    search,
    size ? { size: size, offset: (Math.max(1, page || 1) - 1) * size } : { size: FIG_UNPAGED_LIMIT, offset: 0 },
    figNumber,
  );
  await preloadImageLocals(figs.map(f => f.image_local));
  const mapped = figs.map(f => ({ ...f, image_local: resolveImageLocal(f.image_local) }));
  const withCondition = await k.inventory.setManualCondition(uids, mapped, 'fig');

  // The market price ONLY from the cache, in one query for the whole list: a
  // live lookup per entry would make the list wait on BrickLink.
  const prices = await degradations.orElse(
    'market-price',
    k.finances.marketPricesFromCacheForMinifigs(withCondition, viewerId),
    new Map<string, number>(),
  );
  const withPrice = withCondition.map(f => ({ ...f, avg_price: prices.get(String(f.fig_number)) ?? null }));

  return k.household.attachOwners(uids, withPrice);
}
