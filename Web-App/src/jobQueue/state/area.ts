/** The run state facade: markers across processes, the start state, the schedule and the job process lock. */
import type { Database } from '../../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../../infra/area';
import { access, type JobsContext, type JobsDependencies } from '../context';
import * as process from './process';
import * as schedule from './schedule';
import * as startState from './startState';

export function createJobState(a: JobsDependencies, inspect?: Inspect<JobsContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: JobsContext) => ({
      ...bindAll(k, startState, ['reportStartState', 'currentStartState']),
      ...bindAll(k, schedule, ['scheduleChanged']),
      advanceSchedule: bound(k)(schedule.advanceSchedule),
      ...bindAll(k, schedule, ['planAll', 'planMissing', 'dailyTimeOfDay']),
      ...bindAll(k, process, ['registerProcess', 'deregisterProcess']),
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
