/** What follows a failed run: lost lease, interruption, a move to later, or a counted error. */
import { JobInterrupted, JobLost, JobMove, PayloadInvalid } from '../src/jobQueue';
import type { JobsServices, JobKind, JobRow, Handler, Payload } from '../src/jobQueue';
import { errorMessage, logAndContinue } from '../src/infra/error';
import { log } from '../src/infra/log';

/** Also after a final error, otherwise the schedule would end; without a schedule nothing. */
export async function followUpPlan(d: JobsServices, a: JobRow): Promise<void> {
  await d.planNext(a.type).catch(logAndContinue(`jobs:plan ${a.type}`));
}

export async function afterError(
  d: JobsServices,
  a: JobRow,
  b: Handler | undefined,
  payload: Payload<JobKind> | undefined,
  ac: AbortController,
  e: unknown,
): Promise<void> {
  // After an abort the reason of the signal counts, not the exception it caused in the handler.
  const reason: unknown = ac.signal.aborted ? ac.signal.reason : e;
  if (reason instanceof JobLost) {
    log.warn(`[jobs] ${a.type} #${a.id}: ${reason.message}`);
    return;
  }
  if (reason instanceof JobInterrupted) {
    await d.giveBack(a);
    return;
  }
  if (e instanceof JobMove) {
    if (await d.moved(a, e.dueAt, e.reason, e.counts)) {
      if (payload) await d.runAsJobAccount(a, async () => b?.givenUp?.(payload, e.reason, a));
      await followUpPlan(d, a);
    }
    return;
  }
  const text = errorMessage(e);
  log.warn(`[jobs] ${a.type} #${a.id} attempt ${a.attempts}/${a.max_attempts}: ${text}`);
  if (await d.failed(a, text, e instanceof PayloadInvalid)) {
    if (payload) await d.runAsJobAccount(a, async () => b?.givenUp?.(payload, text, a));
    await followUpPlan(d, a);
  }
}
