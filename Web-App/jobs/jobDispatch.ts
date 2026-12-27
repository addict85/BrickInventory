/** One run of a claimed job: payload check, the lease, the handler under the job's account, metrics, what
 * follows an error, and the interruption of all runs on shutdown. */
import { JobInterrupted, JobLost, JobMove, PayloadInvalid } from '../src/jobQueue';
import type { JobContext, JobsServices, JobKind, JobRow, Handler, Payload, Progress } from '../src/jobQueue';
import { errorMessage, logAndContinue } from '../src/infra/error';
import { log } from '../src/infra/log';
import { counter, histogram } from '../src/infra/metrics';

export type HandlerTable = { [A in JobKind]?: Handler<A> };

export interface Run {
  a: JobRow;
  ac: AbortController;
  done: Promise<void>;
}

const jobRuns = counter('jobs_runs_total', 'Finished job runs by kind and result.');
const jobDuration = histogram('job_duration_seconds', 'Duration of a job run by kind and result.');

/** The worker holds the lease itself: a handler that never gives a sign of life
 * would otherwise lose its row after the deadline and run twice. */
function holdLease(d: JobsServices, a: JobRow, ac: AbortController, deadlineSec: number): () => void {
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

function contextFor(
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

/** Also after a final error, otherwise the schedule would end; without a schedule nothing. */
async function followUpPlan(d: JobsServices, a: JobRow): Promise<void> {
  await d.planNext(a.type).catch(logAndContinue(`jobs:plan ${a.type}`));
}

async function afterError(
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

export async function runJob(
  d: JobsServices,
  a: JobRow,
  ac: AbortController,
  b: Handler | undefined,
  deadlineSec: number,
  isEnded: () => boolean,
): Promise<void> {
  let payload: Payload<JobKind> | undefined;
  const job = contextFor(d, a, ac, deadlineSec, isEnded);
  const release = holdLease(d, a, ac, deadlineSec);
  const start = process.hrtime.bigint();
  let result = 'ok';
  try {
    // More attempts than allowed: the earlier ones crashed, another one probably would too.
    if (!b || a.attempts > a.max_attempts) throw new Error(b ? 'aborted without a report' : `no handler for ${a.type}`);
    const checked = d.checkPayload(a.type, a.payload);
    payload = checked;
    await d.runAsJobAccount(a, () => b.run(checked, job, a));
    if (await d.done(a)) await followUpPlan(d, a);
  } catch (e) {
    result = e instanceof JobMove ? 'moved' : ac.signal.aborted ? 'interrupted' : 'error';
    await afterError(d, a, b, payload, ac, e);
  } finally {
    release();
    jobRuns.inc({ type: a.type, result });
    jobDuration.observe({ type: a.type, result }, Number(process.hrtime.bigint() - start) / 1e9);
  }
}

/** On shutdown: interrupt all runs, wait for them briefly, and return whatever is
 * still running then — otherwise it would stay on 'running' until the deadline. */
export async function interruptRunning(d: JobsServices, running: Map<string, Run>, waitMs: number): Promise<Run[]> {
  const all = [...running.values()];
  for (const l of all) if (!l.ac.signal.aborted) l.ac.abort(new JobInterrupted());
  await Promise.race([Promise.all(all.map(l => l.done)), new Promise(r => setTimeout(r, waitMs).unref())]);
  const rest = [...running.values()];
  for (const { a } of rest) await backToTable(d, a);
  return rest;
}
