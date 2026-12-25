/** What the services get; separate from area.ts so no import cycle forms. */
import type { Database } from '../../db/database';
import { bindAll, bound, type Context } from '../infra/area';
import type { Clock } from '../infra/clock';
import * as repository from './repository/attempts';

export interface ThrottleDependencies {
  db: Database;
  /** The in-memory fallback's clock. */
  clock: Clock;
}

export const access = (db: Database) => ({
  counter: {
    ...bindAll(db, repository, [
      'read',
      'increase',
      'lock',
      'occupySlot',
      'freeSlot',
      'deleteCounter',
      'deleteCountersWithPrefix',
      'deleteOldCounters',
      'countUp',
      'hourlyState',
      'countHour',
      'countOncePerDay',
    ]),
  },
  apiBudget: {
    claim: bound(db)(repository.claimApiBudget),
    clear: bound(db)(repository.clearApiBudget),
  },
});
export type ThrottleContext = Context<ThrottleDependencies, ReturnType<typeof access>>;
