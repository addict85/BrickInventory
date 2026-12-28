import { asIds, type Viewer, type ScopeInput as Scope } from '../../household';
import { readTogether } from '../../infra/area';
import { changesCursorOf, parsedChangesCursor } from '../../infra/changeCursor';
import { changeHorizon, changedListKeys, WHOLE_LIST } from '../../inventory/readPort';
import * as repo from '../repository/sets';
import { setResponses, viewerOf } from '../read';
import type { SetsContext } from '../context';

/** More changed sets than this cost the client more as single rows than as the paged list.
 * @internal only tests read it */
export const MAX_SET_CHANGES = 1000;

const RESET = { reset: true, cursor: null, sets: [], removed: [] };

/** The rows of the set list changed since [since], read through the list's own query; `removed` are the set
 * numbers that left it. */
export function setsChangesQuery(k: SetsContext, userIdChoice: Viewer | Scope, since: string | null | undefined) {
  return readTogether(k, async t => {
    const uids = asIds(await t.household.scopeFrom(userIdChoice));
    const from = parsedChangesCursor(since, uids);
    if (from === null) return RESET;
    const cursor = changesCursorOf(await changeHorizon(t.db), uids);
    const keys = (await changedListKeys(t.db, uids, 'sets', from, MAX_SET_CHANGES + 1)).map(r => r.key);
    if (keys.length > MAX_SET_CHANGES || keys.includes(WHOLE_LIST)) return RESET;
    if (!keys.length) return { reset: false, cursor, sets: [], removed: [] };
    const listed = await repo.setList(t.db, uids, { only: keys, page: null, themes: false });
    const sets = await setResponses(t, uids, viewerOf(userIdChoice, uids), listed.sets, null);
    const present = new Set(sets.map(s => s.set_number));
    return { reset: false, cursor, sets, removed: keys.filter(k => !present.has(k)) };
  });
}
