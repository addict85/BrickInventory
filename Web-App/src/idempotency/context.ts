/** What the services get; separate from area.ts so no import cycle forms. */
import type { Db } from '../../db/database';
import { bindAll, bound, type Context } from '../infra/area';
import * as repository from './repository/idempotency';
import type { Clock } from '../infra/clock';

export interface IdempotencyDependencies {
  clock: Clock;
  db: Db;
}

export const access = (db: Db) => ({
  repository: {
    ...bindAll(db, repository, ['receipts', 'entry']),
    withEffectNote: bound(db)(repository.withEffectNote),
    ...bindAll(db, repository, [
      'finish',
      'deleteRunning',
      'deleteOtherPrints',
      'deleteOlderThan',
      'oldResponses',
      'replaceResponse',
    ]),
  },
});
export type IdempotencyContext = Context<IdempotencyDependencies, ReturnType<typeof access>>;
