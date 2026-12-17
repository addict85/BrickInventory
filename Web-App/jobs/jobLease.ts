/** The lease of a running job: who holds the row, how long, and what the handler may report. */
import type { JobsServices, JobRow, Progress, JobContext } from '../src/jobQueue';
import { JobLost } from '../src/jobQueue';
import { logAndContinue } from '../src/infra/error';

/** The worker holds the lease itself: a handler that never gives a sign of life
 * would otherwise lose its row after the deadline and run twice. */
export function holdLease(d: JobsServices, a: JobRow, ac: AbortController, deadlineSec: number): () => void {
  const renew = async () => {
    if (ac.signal.aborted) return;
    const ok = await d.heartbeat(a, deadlineSec).catch((e: unknown) => {
      logAndContinue(`jobs:lease ${a.type}`)(e);
      return true;
    });
    if (!ok) ac.abort(new JobLost());
  };
  const t = setInterval(
    () => {
      void renew();
    },
    Math.max(200, Math.floor((deadlineSec * 1000) / 3)),
  );
  t.unref();
  return () => clearInterval(t);
}

/** Reports of a run one after another, otherwise a late state would overtake an earlier one.
 * A failed report fails for its caller, not for all following ones. */
function progressChain(d: JobsServices, a: JobRow, ac: AbortController, deadlineSec: number) {
  let chain: Promise<boolean> = Promise.resolve(true);
  return (f: Progress): Promise<boolean> => {
    const report = () => d.setProgress(a, f, deadlineSec);
    chain = chain.then(report, report).then(ok => {
      if (!ok && !ac.signal.aborted) ac.abort(new JobLost());
      return ok;
    });
    return chain;
  };
}

/** What no longer runs would otherwise stay on 'running' until the deadline; the deadline also heals an error here. */
export async function backToTable(d: JobsServices, a: JobRow): Promise<void> {
  await d.giveBack(a).catch(logAndContinue('jobs:give-back'));
}

export function contextFor(
  d: JobsServices,
  a: JobRow,
  ac: AbortController,
  deadlineSec: number,
  isEnded: () => boolean,
): JobContext {
  return {
    heartbeat: async () => {
      const ok = await d.heartbeat(a, deadlineSec);
      if (!ok && !ac.signal.aborted) ac.abort(new JobLost());
      return ok;
    },
    progress: progressChain(d, a, ac, deadlineSec),
    signal: ac.signal,
    get ended() {
      return isEnded() || ac.signal.aborted;
    },
    attempt: a.attempts,
  };
}
