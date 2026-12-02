/** Reading the queue for the monitor and the requester (waiting, counts, last status, own rows):
 * apart from the writes of the worker, which lease, beat and finish a job. */
import type { DbInterface } from '../../../db/database';
import type { JobKind, Progress, JobStatus } from '../jobs';

/** A row of the job list in the monitor. */
export interface JobListenRow {
  id: string;
  type: string;
  status: string;
  attempts: number;
  max_attempts: number;
  due_at: Date | null;
  deadline_at: Date | null;
  started_at: Date | null;
  created_at: Date | null;
  updated_at: Date | null;
  progress: Progress | null;
  error_message: string | null;
  user_id: number | null;
  scheduled: boolean;
  waiting: boolean;
  set_number: string | null;
}

export interface WaitingRow {
  payload: Record<string, unknown>;
  due_at: Date;
  error_message: string | null;
  created_at: Date | null;
}

/** Waiting and running jobs of a kind, by due time. */
export function waitingTheKind(db: DbInterface, kind: string) {
  return db.all<WaitingRow>(
    `SELECT payload, due_at, error_message, created_at FROM jobs
      WHERE type = $1 AND status IN ('pending', 'running') ORDER BY due_at, id`,
    [kind],
  );
}

export function numbersTheKind(db: DbInterface, kind: string) {
  return db.get<{ waiting: number; due: number }>(
    `SELECT COUNT(*)::int AS waiting, COUNT(*) FILTER (WHERE due_at <= NOW())::int AS due
       FROM jobs WHERE type = $1 AND status IN ('pending', 'running')`,
    [kind],
  );
}

/** Without payload (whole lists) and without account, because the admin sees the list. */
export function jobList(db: DbInterface, status: string[], kind: string | null) {
  return db.all<JobListenRow>(
    `SELECT id::text AS id, type, status, attempts, max_attempts, due_at, deadline_at, started_at, created_at,
            updated_at, progress, error_message, COALESCE(dedupe_key LIKE 'plan:%', false) AS scheduled, waiting,
            payload->>'set_number' AS set_number
       FROM jobs
      WHERE status = ANY($1) AND ($2::text IS NULL OR type = $2)
      ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'pending' THEN 1 WHEN 'error' THEN 2 ELSE 3 END,
               due_at, id
      LIMIT 200`,
    [status, kind],
  );
}

export interface LastStatus {
  type: JobKind;
  status: JobStatus;
  progress: Progress | null;
  error_message: string | null;
  updated_at: Date | null;
}
/** Per kind the running job, otherwise the most recently finished one, otherwise the next scheduled one. */
export function lastPerKind(db: DbInterface, kinds: readonly JobKind[]) {
  return db.all<LastStatus>(
    `SELECT DISTINCT ON (type) type, status, progress, error_message, updated_at FROM jobs
      WHERE type = ANY($1)
      ORDER BY type, CASE status WHEN 'running' THEN 0 WHEN 'pending' THEN 2 ELSE 1 END, updated_at DESC`,
    [[...kinds]],
  );
}

export function countsByKindAndStatus(db: DbInterface) {
  return db.all<{ type: string; status: string; count: number }>(
    `SELECT type, status, COUNT(*)::int AS count FROM jobs GROUP BY type, status ORDER BY type, status`,
  );
}

export function runningPauses(db: DbInterface) {
  return db.all<{ type: string; until_at: Date; reason: string | null }>(
    `SELECT type, until_at, reason FROM job_pauses WHERE until_at > NOW() ORDER BY until_at`,
  );
}

export function jobStatus(db: DbInterface, id: string, uid: number) {
  return db.get<{ status: JobStatus; progress: Progress | null; result: Record<string, unknown> | null }>(
    'SELECT status, progress, result FROM jobs WHERE id = $1 AND user_id = $2',
    [id, uid],
  );
}

/** Whatever was due later gets its turn by `dueBy`. */
export function pullAppointmentsBefore(db: DbInterface, kind: string, dueBy: Date) {
  return db.run(`UPDATE jobs SET due_at = $1 WHERE type = $2 AND status = 'pending' AND due_at > NOW()`, [dueBy, kind]);
}

export async function writeResult(db: DbInterface, id: string, result: Record<string, unknown> | null): Promise<void> {
  await db.run('UPDATE jobs SET result = $2 WHERE id = $1', [id, result === null ? null : JSON.stringify(result)]);
}

/** Only the own one: the key is in the address, it alone grants no right. */
export function ownRow(db: DbInterface, kind: string, key: string, uid: number) {
  return db.get<{
    status: JobStatus;
    error_message: string | null;
    user_id: number | null;
    progress: Progress | null;
  }>(
    `SELECT status, error_message, user_id, progress FROM jobs
      WHERE type = $3 AND dedupe_key = $1 AND user_id = $2 ORDER BY id DESC LIMIT 1`,
    [key, uid, kind],
  );
}

/** The latest job of a key that belongs to no account (e.g. a set's instructions). */
export function sharedRow(db: DbInterface, kind: string, key: string) {
  return db.get<{ status: JobStatus; error_message: string | null }>(
    `SELECT status, error_message FROM jobs
      WHERE type = $2 AND dedupe_key = $1 AND user_id IS NULL ORDER BY id DESC LIMIT 1`,
    [key, kind],
  );
}

/** A stuck one no longer counts after `deadlineSec`. */
export function countRunningRows(db: DbInterface, kind: string, uid: number, deadlineSec: number) {
  return db.get<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM jobs
      WHERE type = $3 AND user_id = $1 AND status IN ('pending', 'running')
        AND created_at > NOW() - make_interval(secs => $2)`,
    [uid, deadlineSec, kind],
  );
}

export function deleteOwnRow(db: DbInterface, kind: string, key: string, uid: number) {
  return db.run(`DELETE FROM jobs WHERE type = $3 AND dedupe_key = $1 AND user_id = $2 AND status <> 'running'`, [
    key,
    uid,
    kind,
  ]);
}

/** Finished ones after the deadline expires; returns their keys so that files go along. */
export function deleteEndedRows(db: DbInterface, kind: string, deadlineSec: number) {
  return db.all<{ dedupe_key: string }>(
    `DELETE FROM jobs WHERE type = $2 AND status IN ('done', 'error', 'cancelled')
        AND updated_at < NOW() - make_interval(secs => $1)
     RETURNING dedupe_key`,
    [deadlineSec, kind],
  );
}
