/** The administrator's facade on the queue: overview, tiles per kind, cancel, retry, empty and clean up. */
import type { Database } from '../../../db/database';
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import { access, type JobsContext, type JobsDependencies } from '../context';
import * as background from './background';

export function createJobAdmin(a: JobsDependencies, inspect?: Inspect<JobsContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: JobsContext) => ({
      ...bindAll(k, background),
      // Per kind the running job, otherwise the most recently finished one: the admin's tiles.
      lastPerKind: k.jobs.lastPerKind,
      cleanCompletedOn: k.jobs.cleanCompletedOn,
    }),
    inspect,
  );
}

export type JobAdminServices = ReturnType<typeof createJobAdmin>;
