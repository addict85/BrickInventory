import { asIds, type Viewer } from '../household';
import { readTogether } from '../infra/area';
import { changesCursorOf, parsedChangesCursor } from '../infra/changeCursor';
import { changeHorizon, changedListKeys, WHOLE_LIST } from '../inventory/readPort';
import { figResponses } from './queries';
import type { MinifigsContext } from './context';

/** More changed groups than this cost the client more as single rows than as the whole list. */
const MAX_FIG_CHANGES = 1000;

const SOURCES = ['set', 'manual'] as const;
const RESET = { reset: true, cursor: null, figs: [], removed: [] };

/** The groups of the minifigure list changed since [since], read through the list's own query; `source` filters
 * like the list's. `removed` names the groups (number and source) that left it. */
export function figsChangesQuery(
  k: MinifigsContext,
  userIdChoice: Viewer | number | number[],
  since: string | null | undefined,
  source: string | null | undefined,
) {
  return readTogether(k, async t => {
    const uids = asIds(await t.household.scopeFrom(userIdChoice));
    const from = parsedChangesCursor(since, uids);
    if (from === null) return RESET;
    const cursor = changesCursorOf(await changeHorizon(t.db), uids);
    const keys = (await changedListKeys(t.db, uids, 'figs', from, MAX_FIG_CHANGES + 1)).map(r => r.key);
    if (keys.length > MAX_FIG_CHANGES || keys.includes(WHOLE_LIST)) return RESET;
    if (!keys.length) return { reset: false, cursor, figs: [], removed: [] };
    const { figs } = await t.minifigsList.groupedMinifigs(uids, {
      source: source ?? null,
      setNumber: null,
      keys,
      page: null,
    });
    const present = new Set(figs.map(f => `${f.fig_key}|${f.source}`));
    const sources = SOURCES.filter(s => !source || s === source);
    const removed = keys.flatMap(key =>
      sources.filter(s => !present.has(`${key}|${s}`)).map(s => ({ fig_key: key, source: s })),
    );
    return { reset: false, cursor, figs: await figResponses(t, uids, figs), removed };
  });
}
