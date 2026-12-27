import { preloadImageLocals } from '../images';
import { asIds, type Viewer, type ScopeInput as Scope } from '../household';
import { readTogether } from '../infra/area';
import { summaryFresh } from './summary';
import { partAsResponse } from './queries';
import { changesCursor, parsedCursor } from './changeCursor';
import type { PartsContext } from './context';

/** More changed groups than this cost the client more as single rows than as the paged list.
 * @internal only tests read it */
export const MAX_CHANGES = 2000;

const RESET = { reset: true, cursor: null, parts: [], removed: [] };

/** The groups of the app's parts list (the summary without manual parts) changed since [since]. */
export function partsChangesQuery(k: PartsContext, userIdChoice: Viewer | Scope, since: string | null | undefined) {
  return readTogether(k, async t => {
    const uids = asIds(await t.household.scopeFrom(userIdChoice));
    const from = parsedCursor(since, uids);
    if (from === null) return RESET;
    const cursor = await changesCursor(t, uids);
    // Without a summary the list came from the live query, whose rows carry no transaction.
    if (!(await summaryFresh(t, uids))) return RESET;
    const groups = await t.partsList.changedGroups(uids, from, MAX_CHANGES + 1);
    if (groups.length > MAX_CHANGES) return RESET;
    if (!groups.length) return { reset: false, cursor, parts: [], removed: [] };
    const { rows } = await t.partsList.pageFromSummary(
      uids,
      { groups: { keys: groups.map(g => g.part_key), colors: groups.map(g => g.color_id) } },
      { size: groups.length, offset: 0, withSets: false, order: 'color', count: false },
    );
    await preloadImageLocals(rows.map(r => r.image_local));
    const present = new Set(rows.map(r => `${r.sort_key}|${r.color_id}`));
    const removed = groups
      .filter(g => !present.has(`${g.part_key}|${g.color_id}`))
      .map(g => ({ bl_part_number: g.part_key, color_id: g.color_id }));
    return { reset: false, cursor, parts: rows.map(partAsResponse), removed };
  });
}
