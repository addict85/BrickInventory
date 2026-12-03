import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { cleanup, cleanupDaily } from './cleanup';
import { FOLLOW_UP_STEPS, runFollowUp } from './startFollowUpRuns';
import type { ManagementContext } from './context';

const EMPTY = z.object({});
const FollowUpPayload = z.object({ schritt: z.enum(FOLLOW_UP_STEPS) });

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    followup: typeof FollowUpPayload;
    cleanup: typeof EMPTY;
    cleanup_daily: typeof EMPTY;
  }
}

export function managementJobKinds(k: ManagementContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'followup',
      payload: FollowUpPayload,
      run: (n, l) => runFollowUp(k, n, l),
      crossAccount: 'legacy data and catalog of all accounts',
    }),
    jobKind({
      kind: 'cleanup',
      payload: EMPTY,
      run: (_n, l) => cleanup(k, l),
      exclusive: true,
      crossAccount: 'leftovers of all accounts',
      schedule: { minutes: { preset: 60 } },
    }),
    jobKind({
      kind: 'cleanup_daily',
      payload: EMPTY,
      run: (_n, l) => cleanupDaily(k, l),
      exclusive: true,
      crossAccount: 'leftovers of all accounts',
      schedule: { minutes: { preset: 24 * 60 } },
    }),
  ];
}
