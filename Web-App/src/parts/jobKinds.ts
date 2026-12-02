import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { runCatalogFollowUp } from './summary';
import type { PartsContext } from './context';

const EMPTY = z.object({});

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    catalog_followup: typeof EMPTY;
  }
}

/** The web process doesn't change the catalog outside system scope; the follow-up for the summary is the job's. */
export function partsJobKinds(k: PartsContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'catalog_followup',
      payload: EMPTY,
      run: async () => void (await runCatalogFollowUp(k)),
      crossAccount: 'Parts summary of all accounts',
    }),
  ];
}
