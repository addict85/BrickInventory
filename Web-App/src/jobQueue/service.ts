/** Every change someone is waiting for wakes them via NOTIFY: new jobs
 * the job process, status changes the status stream. If a NOTIFY gets lost,
 * the worker finds the job on its tick. */
import { asRequest, inSystemContext } from '../infra/accountContext';
import * as repo from './repository/jobs';
import {
  JobLost,
  type JobKind,
  type JobStatus,
  type JobRow,
  type Claim,
  type Enqueue,
  type Progress,
  type PayloadInput,
} from './jobs';
import { logAndContinue } from '../infra/error';
import { signal } from '../infra/event';
import type { JobsContext } from './context';

/** A new or again due job wakes the job process; the payload names the kind. */
const NEW_JOB = signal(repo.JOB_CHANNEL);
/** A status change wakes the status streams; the payload names the key. */
const JOB_STATUS = signal(repo.JOB_STATUS_CHANNEL);

export function wakeWorker(k: JobsContext, kind: string): Promise<void> {
  return NEW_JOB.report(k.db.notification, kind);
}

async function reportStatus(k: JobsContext, job: { s: string } | undefined): Promise<void> {
  if (job) await JOB_STATUS.report(k.db.notification, job.s);
}

/** 30 s, doubled per attempt, at most one hour. */
function waitTimeSec(attempt: number): number {
  return Math.min(3600, 30 * 2 ** Math.max(0, attempt - 1));
}

/** Only a new job wakes the worker; one already open did so when it was filed. NOTIFY takes a lock shared by the
 * whole server until its COMMIT is on disk, so a needless one makes a reading request wait for other writers. */
export async function enqueue<A extends JobKind>(
  k: JobsContext,
  kind: A,
  payload: PayloadInput<A>,
  o: Enqueue = {},
): Promise<string | null> {
  const id = await k.jobs.addJob(kind, k.kinds.check(kind, payload), o);
  if (id) await wakeWorker(k, kind);
  return id;
}

/** A job of the requesting account (or its sub-account), also in its transaction:
 * without a system frame, row security checks that user_id belongs to the household. */
export async function enqueueOwn<A extends JobKind>(
  k: JobsContext,
  kind: A,
  payload: PayloadInput<A>,
  o: Enqueue & { userId: number },
): Promise<string | null> {
  const id = await k.jobs.addOwnJob(kind, k.kinds.check(kind, payload), o);
  if (id) await wakeWorker(k, kind);
  return id;
}

/** Per key at most one waiting job that adds the new entries of the list `list` to
 * its own: every report extends instead of creating a second job. */
export async function supplementListJob<A extends JobKind>(
  k: JobsContext,
  kind: A,
  payload: PayloadInput<A>,
  o: { key: string; list: string; atMost: number; userId: number },
): Promise<string> {
  const n = k.kinds.check(kind, payload);
  const id = await k.jobs.enqueueList(kind, n as object, o);
  await wakeWorker(k, kind);
  return id;
}

/** Also counts as a sign of life. done and total are counts (contract
 * and app: integer); a fraction like 5.532 of 8 steps showed up as "5.532 / 8". */
export async function setProgress(kx: JobsContext, a: Claim, f: Progress, deadlineSec: number): Promise<boolean> {
  const state: Progress = { ...f };
  for (const k of ['done', 'total'] as const) {
    const x = f[k];
    if (typeof x === 'number' && Number.isFinite(x)) state[k] = Math.floor(x);
  }
  const row = await kx.jobs.writeProgress(a, state, deadlineSec);
  await reportStatus(kx, row);
  return !!row;
}

export async function done(k: JobsContext, a: Claim & Pick<JobRow, 'type'>): Promise<boolean> {
  const kind = k.kinds.fromValue(a.type);
  const row = kind?.forgetWhenDone ? await k.jobs.deleteDone(a) : await k.jobs.setDone(a, !!kind?.discardPayload);
  await reportStatus(k, row);
  return !!row;
}

/** @returns true if it was the last attempt and the job is now 'error' */
export async function failed(k: JobsContext, a: JobRow, error: string, immediatelyFinal = false): Promise<boolean> {
  const final = immediatelyFinal || a.attempts >= a.max_attempts;
  const row = await k.jobs.setFailed(a, final, error, waitTimeSec(a.attempts));
  await reportStatus(k, row);
  return final && !!row;
}

/** E.g. after throttling by the remote side.
 * @returns true if the attempt counted and it was the last one (then 'error') */
export async function moved(k: JobsContext, a: JobRow, dueAt: Date, reason: string, counts: boolean): Promise<boolean> {
  const final = counts && a.attempts >= a.max_attempts;
  const row = await k.jobs.setMoved(a, final, dueAt, reason, counts);
  await reportStatus(k, row);
  return final && !!row;
}

export async function endPause(k: JobsContext, kind: JobKind): Promise<void> {
  await k.jobs.deletePause(kind);
  await wakeWorker(k, kind);
}

/** A running one stops at its next sign of life. */
export async function abortJob(k: JobsContext, id: string): Promise<JobRow | null> {
  const a = await k.jobs.setAborted(id);
  if (a) await reportStatus(k, { s: a.dedupe_key ?? a.id });
  return a;
}

export async function repeat(k: JobsContext, id: string): Promise<boolean> {
  const yes = await k.jobs.placeAgainOne(id);
  if (yes) await wakeWorker(k, 'wiederholt');
  return yes;
}

export async function pullBefore(k: JobsContext, kind: JobKind, key?: string): Promise<number> {
  const n = await k.jobs.makeDue(kind, key);
  if (n > 0) await wakeWorker(k, kind);
  return n;
}

/** Every status with a number, even 0. */
export async function countKind(k: JobsContext, kind: JobKind): Promise<Record<JobStatus, number>> {
  const from = { pending: 0, running: 0, done: 0, error: 0, cancelled: 0 };
  for (const row of await k.jobs.statusNumbers(kind)) from[row.status] = row.n;
  return from;
}

/** A job with an account runs like a request of that account, even from within a system frame:
 * row security applies to it as to the account, and an import of a sub-account
 * counts against its share of the third-party quota. */
export async function runAsJobAccount<T>(
  k: JobsContext,
  a: Pick<JobRow, 'type' | 'user_id'>,
  f: () => Promise<T>,
): Promise<T> {
  if (a.user_id == null) return inJobFrame(k, a, f);
  const u = await k.jobs.accountRole(a.user_id);
  return asRequest({ apiUser: { user_id: a.user_id, is_admin: !!u?.is_admin } }, f);
}

/** A job without an account: in the system frame only if its kind is registered as
 * cross-account (its registration's crossAccount), otherwise without account and without system frame. */
export function inJobFrame<T>(k: JobsContext, a: Pick<JobRow, 'type'>, f: () => Promise<T>): Promise<T> {
  const reason = k.kinds.fromValue(a.type)?.crossAccount;
  return reason ? inSystemContext(`job ${a.type}: ${reason}`, f) : asRequest({}, f);
}

/** Wakes on every status change of a job, also from the job process; returns the unsubscribe. */
export function atJobStatus(k: JobsContext, f: (key?: string) => void): () => void {
  return JOB_STATUS.listen(k.db.notification, f);
}

/** Wakes as soon as a job is queued anywhere; returns the unsubscribe. */
export function atNewJob(k: JobsContext, f: () => void): () => void {
  return NEW_JOB.listen(k.db.notification, f);
}

/** An abort via the admin announces itself via NOTIFY: the affected running jobs check immediately
 * whether they still hold their row, instead of only at the next sign of life. */
export function checkMembership(
  k: JobsContext,
  runs: Iterable<{ a: JobRow; ac: AbortController }>,
  key?: string,
): void {
  for (const { a, ac } of runs) {
    if (ac.signal.aborted || (key !== undefined && key !== (a.dedupe_key ?? a.id))) continue;
    void k.jobs.belongsStill(a).then(
      yes => {
        if (!yes && !ac.signal.aborted) ac.abort(new JobLost());
      },
      logAndContinue(`jobs:state ${a.type}`),
    );
  }
}
