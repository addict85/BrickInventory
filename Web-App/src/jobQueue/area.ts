import type { Db } from '../../db/database';
import { bound, buildArea, type Inspect } from '../infra/area';
import { Compartments } from '../infra/cache';
import { Kinds, type JobKindRegistration } from './kinds';
import * as service from './service';
import * as resubmission from './resubmission';
import { createJobAdmin } from './admin';
import { createJobState, planNext } from './state';
import { createJobTracking } from './tracking';
import { access, type JobsDependencies, type JobsContext } from './context';

export type { JobsDependencies, JobsContext } from './context';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<JobsContext> | undefined;

/** The kinds are registered by the wiring (registerKind); until then the queue accepts none. The queue and
 * its worker side form `jobQueue`; what accounts follow, run state and schedule, and the administrator's
 * view are facades of their own over the same dependencies (tracking/, state/, admin/). */
export function createJobs(a: Omit<JobsDependencies, 'compartments' | 'kinds'>, inspect?: InspectFacade) {
  const kinds = new Kinds();
  const deps: JobsDependencies = { ...a, compartments: new Compartments(), kinds };
  return {
    jobQueue: createQueue(deps, inspect?.('jobQueue')),
    jobTracking: createJobTracking(deps, inspect?.('jobTracking')),
    jobState: createJobState(deps, inspect?.('jobState')),
    jobAdmin: createJobAdmin(deps, inspect?.('jobAdmin')),
  };
}

function createQueue(deps: JobsDependencies, inspect?: Inspect<JobsContext>) {
  const { kinds } = deps;
  return buildArea(
    deps,
    (db: Db) => access(db, deps.readContract),
    (k: JobsContext) => ({
      registerKind: (registration: JobKindRegistration) => kinds.register(registration),
      registeredKinds: () => kinds.all(),
      checkPayload: kinds.check.bind(kinds) as Kinds['check'],
      supplementListJob: bound(k)(service.supplementListJob),
      setProgress: bound(k)(service.setProgress),
      done: bound(k)(service.done),
      failed: bound(k)(service.failed),
      moved: bound(k)(service.moved),
      endPause: bound(k)(service.endPause),
      countKind: bound(k)(service.countKind),
      atJobStatus: bound(k)(service.atJobStatus),
      atNewJob: bound(k)(service.atNewJob),
      checkMembership: bound(k)(service.checkMembership),
      enqueue: bound(k)(service.enqueue),
      enqueueOwn: bound(k)(service.enqueueOwn),
      runAsJobAccount: bound(k)(service.runAsJobAccount),
      resubmission: {
        rememberBefore: bound(k)(resubmission.rememberBefore),
        forget: bound(k)(resubmission.forget),
        now: bound(k)(resubmission.now),
        prefer: bound(k)(resubmission.prefer),
        waiting: bound(k)(resubmission.waiting),
        numbers: bound(k)(resubmission.numbers),
      },
      // The worker plans a kind's next run after each run (jobs/jobFailure.ts).
      planNext: bound(k)(planNext),
      // Lease, claim and return for the worker (jobs/jobLease.ts, jobs/jobWorker.ts).
      heartbeat: k.jobs.heartbeat,
      claimJob: k.jobs.claimJob,
      giveBack: k.jobs.giveBack,
      rememberExclusive: k.jobs.rememberExclusive,
      // Pauses of a kind (throttling CDN, Brickset).
      pauseKind: k.jobs.pauseKind,
      readPause: k.jobs.readPause,
    }),
    inspect,
  );
}

export type JobsServices = ReturnType<typeof createJobs>['jobQueue'];
export type { JobTrackingServices } from './tracking';
export type { JobStateServices } from './state';
export type { JobAdminServices } from './admin';
