/** The accesses facade: browser sessions and app tokens of the own account, their limit and version. */
import { bindAll, bound, type Inspect } from '../../infra/area';
import { currentSessionVersion, sessionVersionFromDb } from '../session';
import { buildAccountArea, type AccountContext, type AccountDependencies } from '../context';
import * as accesses from './accesses';
import { endOther, limitSessions } from './accessEnd';

export function createAccesses(a: AccountDependencies, inspect?: Inspect<AccountContext>) {
  return buildAccountArea(
    a,
    (k: AccountContext) => ({
      ...bindAll(k, accesses),
      endOther: bound(k)(endOther),
      limit: bound(k)(limitSessions),
      versionFromDb: bound(k)(sessionVersionFromDb),
      currentVersion: bound(k)(currentSessionVersion),
    }),
    inspect,
  );
}

export type AccessesServices = ReturnType<typeof createAccesses>;
