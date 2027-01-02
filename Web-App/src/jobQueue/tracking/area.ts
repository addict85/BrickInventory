/** The tracking facade: jobs an account follows by key (imports, PDFs), their progress, result and end. */
import type { Database } from '../../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../../infra/area';
import { access, type JobsContext, type JobsDependencies } from '../context';
import * as importAsJob from './importAsJob';
import * as importJob from './importJob';
import * as own from './own';

export function createJobTracking(a: JobsDependencies, inspect?: Inspect<JobsContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: JobsContext) => ({
      ...bindAll(k, importAsJob, ['setResult', 'setSlotError', 'markStarted', 'wasStarted']),
      waitForJob: bound(k)(importAsJob.waitForJob),
      reportJobStatus: bound(k)(importJob.emitJobStatus),
      ...bindAll(k, importJob, [
        'jobGet',
        'jobSet',
        'jobUpdate',
        'setImportProgress',
        'onImportStatus',
        'startJob',
        'reportJob',
        'finishJob',
        'isAborted',
      ]),
      ...bindAll(k, own),
    }),
    inspect,
  );
}

export type JobTrackingServices = ReturnType<typeof createJobTracking>;
