/** What the services get; separate from area.ts so no import cycle forms. */
import type { Database } from '../../db/database';
import { bindAll, bound, type Context } from '../infra/area';
import * as repository from './repository/idempotency';
import type { Clock } from '../infra/clock';

export interface IdempotencyDependencies {
  clock: Clock;
  db: Database;
}

export const access = (db: Database) => ({
  repository: {
    ...bindAll(db, repository, ['claimKey', 'entry']),
    withEffectNote: bound(db)(repository.withEffectNote),
    ...bindAll(db, repository, [
      'finish',
      'deleteRunning',
      'deleteOtherFingerprints',
      'deleteOlderThan',
      'oldResponses',
      'replaceResponse',
    ]),
  },
});
export type IdempotencyContext = Context<IdempotencyDependencies, ReturnType<typeof access>>;
