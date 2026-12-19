/** The tracking facade: jobs an account follows by key (imports, PDFs), their progress, result and end. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type JobsContext, type JobsDependencies } from '../context';
import * as importAsJob from './importAsJob';
import * as importJob from './importJob';
import * as own from './own';

export function createJobTracking(a: JobsDependencies, inspect?: Inspect<JobsContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: JobsContext) => ({
      setResult: bound(k)(importAsJob.setResult),
      setSlotError: bound(k)(importAsJob.setSlotError),
      waitOnJob: bound(k)(importAsJob.waitOnJob),
      reportJobStatus: bound(k)(importJob.emitJobStatus),
      jobGet: bound(k)(importJob.jobGet),
      jobSet: bound(k)(importJob.jobSet),
      jobUpdate: bound(k)(importJob.jobUpdate),
      setImportProgress: bound(k)(importJob.setImportProgress),
      atImportStatus: bound(k)(importJob.atImportStatus),
      startJob: bound(k)(importJob.startJob),
      reportJob: bound(k)(importJob.reportJob),
      finishJob: bound(k)(importJob.finishJob),
      isAborted: bound(k)(importJob.isAborted),
      ownJob: bound(k)(own.ownJob),
      sharedJob: bound(k)(own.sharedJob),
      deleteOwn: bound(k)(own.deleteOwn),
      countRunning: bound(k)(own.countRunning),
      deleteEnded: bound(k)(own.deleteEnded),
    }),
    inspect,
  );
}

export type JobTrackingServices = ReturnType<typeof createJobTracking>;
