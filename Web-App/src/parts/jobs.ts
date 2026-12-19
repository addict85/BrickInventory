import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { rebuildSummaryJob, runCatalogFollowUp } from './summary';
import type { PartsContext } from './context';

const EMPTY = z.object({});
const ACCOUNT = z.object({ user_id: z.number().int().positive() });

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    catalog_followup: typeof EMPTY;
    parts_summary: typeof ACCOUNT;
  }
}

/** The web process doesn't change the catalog outside system scope; the follow-up for the summary is the job's.
 * The summary's rebuild takes seconds per account: a job, not work hanging off a request. */
export function partsJobKinds(k: PartsContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'catalog_followup',
      payload: EMPTY,
      run: async () => void (await runCatalogFollowUp(k)),
      crossAccount: 'Parts summary of all accounts',
    }),
    jobKind({
      kind: 'parts_summary',
      payload: ACCOUNT,
      run: n => rebuildSummaryJob(k, n.user_id),
      forgetWhenDone: true,
    }),
  ];
}
