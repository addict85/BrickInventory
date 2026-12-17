/** One run of a claimed job: payload check, the handler under the job's account, metrics, and the
 * interruption of all runs on shutdown. */
import { JobInterrupted, JobMove, receiptId } from '../src/jobQueue';
import type { JobsServices, JobKind, JobRow, Handler, Payload } from '../src/jobQueue';
import { logAndContinue } from '../src/infra/error';
import { counter, histogram } from '../src/infra/metrics';
import { backToTable, contextFor, holdLease } from './jobLease';
import { afterError, followUpPlan } from './jobFailure';

export type HandlerTable = { [A in JobKind]?: Handler<A> };

export interface Run {
  a: JobRow;
  ac: AbortController;
  done: Promise<void>;
}

const jobRuns = counter('jobs_runs_total', 'Finished job runs by kind and result.');
const jobDuration = histogram('job_duration_seconds', 'Duration of a job run by kind and result.');

export async function runJobFrom(
  d: JobsServices,
  a: JobRow,
  ac: AbortController,
  b: Handler | undefined,
  deadlineSec: number,
  isEnded: () => boolean,
): Promise<void> {
  let payload: Payload<JobKind> | undefined;
  const k = contextFor(d, a, ac, deadlineSec, isEnded);
  const release = holdLease(d, a, ac, deadlineSec);
  const start = process.hrtime.bigint();
  let result = 'ok';
  try {
    // More attempts than allowed: the earlier ones crashed, another one probably would too.
    if (!b || a.attempts > a.max_attempts) throw new Error(b ? 'aborted without a report' : `no handler for ${a.type}`);
    const checked = d.checkPayload(a.type, a.payload);
    payload = checked;
    await d.runAsJobAccount(a, () => b.run(checked, k, a));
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

/** What a worker hands in to claim: its kinds, the running runs and whether it is ending. */
export interface Claimer {
  d: JobsServices;
  editor: HandlerTable;
  kinds: string[];
  exclusive: string[];
  deadlineSec: number;
  running: Map<string, Run>;
  isEnded: () => boolean;
  /** The exclusive kinds are known to the queue before the first claim. */
  ready: Promise<unknown>;
}

/** Claims the next due row and starts its run; a row claimed while the worker ends goes straight back. */
export async function claimAndStart(c: Claimer): Promise<Run | null> {
  await c.ready;
  const a = await c.d.claimJob(c.kinds, c.deadlineSec, receiptId(), c.exclusive, [...c.running.keys()]);
  if (!a) return null;
  if (c.isEnded()) {
    await backToTable(c.d, a);
    return null;
  }
  const ac = new AbortController();
  const current: Run = { a, ac, done: Promise.resolve() };
  c.running.set(a.id, current);
  // No frame around the run: the execution sets it per account (runAsJobAccount).
  current.done = runJobFrom(c.d, a, ac, c.editor[a.type], c.deadlineSec, c.isEnded)
    .catch(logAndContinue(`jobs:${a.type}`))
    .finally(() => c.running.delete(a.id));
  return current;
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
