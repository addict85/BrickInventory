/** The administrator's facade on the queue: overview, tiles per kind, cancel, retry, empty and clean up. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type JobsContext, type JobsDependencies } from '../context';
import * as background from './background';

export function createJobAdmin(a: JobsDependencies, inspect?: Inspect<JobsContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: JobsContext) => ({
      jobsInOverview: bound(k)(background.jobsInOverview),
      emptyJobKind: bound(k)(background.emptyJobKind),
      jobKindNow: bound(k)(background.jobKindNow),
      cancelJob: bound(k)(background.cancelJob),
      retryJob: bound(k)(background.retryJob),
      // Per kind the running job, otherwise the most recently finished one: the admin's tiles.
      lastPerKind: k.jobs.lastPerKind,
      cleanCompletedOn: k.jobs.cleanCompletedOn,
    }),
    inspect,
  );
}

export type JobAdminServices = ReturnType<typeof createJobAdmin>;
