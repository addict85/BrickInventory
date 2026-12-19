/** The run state facade: markers across processes, the start state, the schedule and the job process lock. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type JobsContext, type JobsDependencies } from '../context';
import * as process from './process';
import * as schedule from './schedule';
import * as startState from './startState';

export function createJobState(a: JobsDependencies, inspect?: Inspect<JobsContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: JobsContext) => ({
      reportStartState: bound(k)(startState.reportStartState),
      currentStartState: bound(k)(startState.currentStartState),
      scheduleChanged: bound(k)(schedule.scheduleChanged),
      advanceSchedule: bound(k)(schedule.advanceSchedule),
      planAll: bound(k)(schedule.planAll),
      dailyTimeOfDay: bound(k)(schedule.dailyTimeOfDay),
      registerProcess: bound(k)(process.registerProcess),
      deregisterProcess: bound(k)(process.deregisterProcess),
      // Markers across process boundaries (sign of life, legacy data, reconciliation); read by the admin.
      readState: k.runState.readState,
      setState: k.runState.setState,
      deleteState: k.runState.deleteState,
      countState: k.runState.countState,
    }),
    inspect,
  );
}

export type JobStateServices = ReturnType<typeof createJobState>;
