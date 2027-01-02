/** A job whose result the request waits for (e.g. an import): if the web process
 * aborts, it keeps running, and third-party fetches do not burden the process that serves the pages. */
import { onJobStatus, enqueue } from '../service';
import type { JobKind, Progress, PayloadInput } from '../jobs';
import { DomainError, failDomain, type ErrorKind, type ErrorCode } from '../../infra/errorTexts';
import type { JobsContext } from '../context';

/** The request waits this long; afterwards the job keeps running in the background. */
const IMPORT_WAIT_MS = 10 * 60_000;
/** The end of a job announces itself (onJobStatus); in between the row is read ever more rarely, for the progress
 * and in case a signal got lost: short imports answer at once, a long one is read once a second at most. */
const FIRST_LOOK_MS = 150;
const PROGRESS_LOOK_MS = 1000;
const FALLBACK_LOOK_MS = 5000;

/** What the job stores: the result, or the domain error the route reports. */
type Stored = {
  result?: Record<string, unknown>;
  /** Writing has begun (markStarted): on a row that is not done it is no result yet. */
  started?: true;
  domainError?: { code: ErrorCode; kind: ErrorKind; vars?: Record<string, string | number> };
};

export async function setResult(k: JobsContext, id: string, result: Record<string, unknown>): Promise<void> {
  await k.jobs.writeResult(id, { result } satisfies Stored);
}

/** Before the first write of a run that cannot continue where it stopped: an attempt after an interruption finds
 * the mark (wasStarted) and does not write everything a second time. The result replaces it. */
export async function markStarted(k: JobsContext, id: string): Promise<void> {
  await k.jobs.writeResult(id, { started: true } satisfies Stored);
}

export async function wasStarted(k: JobsContext, id: string, userId: number): Promise<boolean> {
  return ((await k.jobs.jobStatus(id, userId))?.result as Stored | null | undefined)?.started === true;
}

/** A domain error (wrong file, missing right) arrives at the request with a code. */
export async function setSlotError(k: JobsContext, id: string, e: DomainError): Promise<void> {
  await k.jobs.writeResult(id, {
    domainError: { code: e.code, kind: e.kind, ...(e.vars ? { vars: e.vars } : {}) },
  } satisfies Stored);
}

/** Passes the progress on only when it changed. */
function onChange(progress?: (f: Progress) => void): (p: Progress | null | undefined) => void {
  let lastUsed = '';
  return p => {
    if (!p || !progress) return;
    const j = JSON.stringify(p);
    if (j === lastUsed) return;
    lastUsed = j;
    progress(p);
  };
}

/** The end of the job as the request sees it: a domain error, a failure, or still waiting (undefined). */
function outcome(s: Awaited<ReturnType<JobsContext['jobs']['jobStatus']>>, timedOut: boolean): Stored | undefined {
  const stored = (s?.result ?? {}) as Stored;
  if (stored.domainError)
    throw new DomainError(stored.domainError.kind ?? 'invalid', stored.domainError.code, stored.domainError.vars);
  if (s?.status === 'done') return stored;
  if (!s || s.status === 'cancelled') failDomain('conflict', 'import_cancelled');
  if (s.status === 'error') failDomain('internal', 'import_failed');
  if (timedOut) failDomain('upstream_timeout', 'import_still_running');
  return undefined;
}

/** Waits for the next status signal of job `id`, at most `ms`; a signal between two waits is kept. */
function statusSignal(k: JobsContext, id: string) {
  let seen = false;
  let wake: (() => void) | null = null;
  const stop = onJobStatus(k, key => {
    if (key && key !== id) return;
    seen = true;
    wake?.();
  });
  const next = async (ms: number) => {
    if (!seen)
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    wake = null;
    seen = false;
  };
  return { next, stop };
}

/** @typeParam T the response the job stores; the contract checks it in the test run. */
export async function waitForJob<T, A extends JobKind>(
  k: JobsContext,
  kind: A,
  payload: PayloadInput<A>,
  o: { userId: number; progress?: (f: Progress) => void; waitMs?: number },
): Promise<T> {
  const uid = o.userId;
  // One attempt: a second run would create already created items once more.
  const id = await enqueue(k, kind, payload, { userId: uid, maxAttempts: 1 });
  if (!id) failDomain('internal', 'internal_error');
  const start = k.clock.now();
  const deadline = start + (o.waitMs ?? IMPORT_WAIT_MS);
  const report = onChange(o.progress);
  const atMost = o.progress ? PROGRESS_LOOK_MS : FALLBACK_LOOK_MS;
  const signal = statusSignal(k, id);
  try {
    for (;;) {
      const s = await k.jobs.jobStatus(id, uid);
      report(s?.progress as Progress | null | undefined);
      const now = k.clock.now();
      const stored = outcome(s, now > deadline);
      if (stored) {
        // Read is read: the result carries names and numbers from the file.
        await k.jobs.clearOwnResult(id, uid);
        return (stored.result ?? {}) as T;
      }
      await signal.next(Math.min(atMost, Math.max(FIRST_LOOK_MS, (now - start) / 4), deadline - now + 1));
    }
  } finally {
    signal.stop();
  }
}
