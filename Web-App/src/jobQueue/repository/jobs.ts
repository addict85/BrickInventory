import type { DbInterface } from '../../../db/database';
import type { JobsReadContract } from '../readContract';
import { randomUUID } from 'node:crypto';
import { LOCKS } from '../../infra/lockNamespaces';
import { attemptsKeyLock, giveKeyLockFree } from '../../../db/txLock';
import type { JobKind, Enqueue, JobRow, Claim, Progress, Pause, JobStatus } from '../jobs';
import type { Columns } from '../../../db/rows';
import { requestSecret } from '../../infra/accountContext';
export * from './jobMonitor';

/** Only the SQL here; waking, waiting times and working on behalf of an account
 * live in the service. What the web process does across accounts (enqueue, schedule, cancel, count) goes
 * through the owner's functions of migration 0225; claiming, beating and finishing run in the jobs
 * service, whose system role holds the table. */
type State = { s: string } | undefined;

/** @returns the identifier, or null if the same job is already open */
export async function addJob(db: DbInterface, kind: JobKind, payload: object, o: Enqueue = {}): Promise<string | null> {
  const row = await db.get<{ id: string | null }>('SELECT sys_job_add($1, $2, $3, $4, $5, $6, $7, $8) AS id', [
    kind,
    JSON.stringify(payload),
    o.userId ?? null,
    o.key ?? null,
    o.maxAttempts ?? 5,
    o.afterSeconds ?? 0,
    o.dueFrom ?? null,
    o.progress ? JSON.stringify(o.progress) : null,
  ]);
  return row?.id ? String(row.id) : null;
}

/** An account's own job under row security, without a system frame (src/jobQueue/context.ts). */
export async function addOwnJob(
  db: DbInterface,
  kind: JobKind,
  payload: object,
  o: Enqueue = {},
): Promise<string | null> {
  const row = await db.get<{ id: string }>(
    `INSERT INTO jobs (type, payload, user_id, dedupe_key, max_attempts, due_at, progress)
     VALUES ($1, $2, $3, $4, $5, COALESCE($7::timestamptz, NOW() + make_interval(secs => $6)), $8)
     ON CONFLICT (dedupe_key) WHERE status = 'pending' DO NOTHING
     RETURNING id`,
    [
      kind,
      JSON.stringify(payload),
      o.userId ?? null,
      o.key ?? null,
      o.maxAttempts ?? 5,
      o.afterSeconds ?? 0,
      o.dueFrom ?? null,
      o.progress ? JSON.stringify(o.progress) : null,
    ],
  );
  return row ? String(row.id) : null;
}

/** Per key one open job that adds the list's new entries to its own:
 * a new list is not a new job. If one is running, at most one open job arises
 * next to it (unique only under 'pending'); duplicate entries exist only once. */
export async function enqueueList(
  db: DbInterface,
  kind: string,
  payload: object,
  o: { key: string; list: string; atMost: number; userId: number },
): Promise<string> {
  const row = await db.get<{ id: string }>(
    `INSERT INTO jobs (type, payload, user_id, dedupe_key) VALUES ($5, $2, $3, $1)
     ON CONFLICT (dedupe_key) WHERE status = 'pending' DO UPDATE SET updated_at = NOW(),
       payload = jsonb_set(jobs.payload, ARRAY[$6::text], (
         SELECT COALESCE(jsonb_agg(p ORDER BY n), '[]'::jsonb) FROM (
           SELECT p, MIN(n) AS n FROM (
             SELECT p, n FROM jsonb_array_elements(jobs.payload->$6) WITH ORDINALITY AS existing(p, n)
             UNION ALL
             SELECT p, n + 1000000 FROM jsonb_array_elements(EXCLUDED.payload->$6) WITH ORDINALITY AS incoming(p, n)
           ) both_lists GROUP BY p ORDER BY MIN(n) LIMIT $4) united))
     RETURNING id`,
    [o.key, JSON.stringify(payload), o.userId, o.atMost, kind, o.list],
  );
  return String(row!.id);
}

/** Back to 'pending', unless a newer open job with the same key
 * already exists: then that one takes over, and this one ends as 'cancelled' — two
 * open ones with one key are forbidden by the index, the UPDATE would otherwise fail. */
const OPEN_OR_REPLACED = `CASE WHEN EXISTS (SELECT 1 FROM jobs z WHERE z.dedupe_key = jobs.dedupe_key
                                   AND z.status = 'pending' AND z.id <> jobs.id)
            THEN 'cancelled' ELSE 'pending' END`;

/** If the twin arises between check and write, the second attempt sees it. */
async function againAtTwin<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === '23505') return f();
    throw e;
  }
}
/** The next due row: first the kinds someone waits for, then the account with the fewest running jobs (those
 * without an account count as one), then by due time. An import that queues hundreds of jobs therefore holds up
 * nobody else, and with nobody else waiting it still gets every place.
 * A 'running' with an expired deadline belongs to a vanished process and
 * is reassigned. SKIP LOCKED: two workers never grab the same row; two
 * exclusive ones of the same kind are prevented by the trigger from migration 0099.
 * @param except identifiers this process is still executing: never reassign to itself */
export async function claimJob(
  db: DbInterface,
  kinds: readonly string[],
  deadlineSec: number,
  occupiedOf: string = randomUUID(),
  exclusive: readonly string[] = [],
  except: readonly string[] = [],
  interactive: readonly string[] = [],
): Promise<JobRow | null> {
  const row = await db.get<RawRow>(
    `UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_by = $1, waiting = false,
            deadline_at = NOW() + make_interval(secs => $2), started_at = NOW(), updated_at = NOW()
      WHERE id = (WITH load AS MATERIALIZED (
                    SELECT COALESCE(r.user_id, 0) AS account, COUNT(*) AS n FROM jobs r
                     WHERE r.status = 'running' AND r.deadline_at >= NOW() GROUP BY 1)
                  SELECT a.id FROM jobs a LEFT JOIN load ON load.account = COALESCE(a.user_id, 0)
                   WHERE a.type = ANY($3)
                     AND a.id::text <> ALL($5::text[])
                     AND ((a.status = 'pending' AND a.due_at <= NOW())
                       OR (a.status = 'running' AND a.deadline_at < NOW()))
                     AND NOT EXISTS (SELECT 1 FROM job_pauses p WHERE p.type = a.type AND p.until_at > NOW())
                     AND NOT ((a.type = ANY($4) OR EXISTS (SELECT 1 FROM job_exclusive_locks e WHERE e.type = a.type))
                          AND EXISTS (SELECT 1 FROM jobs l WHERE l.type = a.type AND l.status = 'running'
                                         AND l.deadline_at >= NOW() AND l.id <> a.id))
                   ORDER BY a.type = ANY($6) DESC, COALESCE(load.n, 0), a.due_at, a.id LIMIT 1
                   FOR UPDATE OF a SKIP LOCKED)
      RETURNING ${COLUMNS}`,
    [occupiedOf, deadlineSec, [...kinds], [...exclusive], [...except], [...interactive]],
  );
  return row ? asRow(row) : null;
}
/** Taking it out is a migration: a worker without the kind is otherwise a test or an old version. */
export async function rememberExclusive(db: DbInterface, exclusive: readonly string[]): Promise<void> {
  if (exclusive.length)
    await db.run('INSERT INTO job_exclusive_locks (type) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [
      [...exclusive],
    ]);
}
/** @returns false if the job no longer belongs to this run (also: aborted) */
export async function heartbeat(db: DbInterface, a: Claim, deadlineSec: number): Promise<boolean> {
  const r = await db.run(
    `UPDATE jobs SET deadline_at = NOW() + make_interval(secs => $3), updated_at = NOW()
      WHERE id = $1 AND locked_by = $2 AND status = 'running'`,
    [a.id, a.locked_by, deadlineSec],
  );
  return (r?.changes ?? 0) > 0;
}
/** Read only: a status change wakes every run; none of them should write while doing so. */
export async function belongsStill(db: DbInterface, a: Claim): Promise<boolean> {
  return !!(await db.get<{ yes: number }>(
    `SELECT 1 AS yes FROM jobs WHERE id = $1 AND locked_by = $2 AND status = 'running'`,
    [a.id, a.locked_by],
  ));
}
export function writeProgress(db: DbInterface, a: Claim, f: Progress, deadlineSec: number): Promise<State> {
  return db.get<{ s: string }>(
    `UPDATE jobs SET progress = $3, deadline_at = NOW() + make_interval(secs => $4), updated_at = NOW()
      WHERE id = $1 AND locked_by = $2 AND status = 'running' RETURNING COALESCE(dedupe_key, id::text) AS s`,
    [a.id, a.locked_by, JSON.stringify(f), deadlineSec],
  );
}
/** PDF and CSV carry whole lists; once done, nobody needs them any more. */
export function setDone(db: DbInterface, a: Claim, discardPayload: boolean): Promise<State> {
  return db.get<{ s: string }>(
    `UPDATE jobs SET status = 'done', locked_by = NULL, error_message = NULL, deadline_at = NULL, updated_at = NOW(),
            payload = CASE WHEN $3 THEN '{}'::jsonb ELSE payload END
      WHERE id = $1 AND locked_by = $2 AND status = 'running' RETURNING COALESCE(dedupe_key, id::text) AS s`,
    [a.id, a.locked_by, discardPayload],
  );
}
/** Like setDone, but the row goes: for kinds with `forgetWhenDone`. */
export function deleteDone(db: DbInterface, a: Claim): Promise<State> {
  return db.get<{ s: string }>(
    `DELETE FROM jobs WHERE id = $1 AND locked_by = $2 AND status = 'running'
     RETURNING COALESCE(dedupe_key, id::text) AS s`,
    [a.id, a.locked_by],
  );
}
export function setFailed(
  db: DbInterface,
  a: Claim,
  final: boolean,
  error: string,
  waitTimeSec: number,
): Promise<State> {
  return againAtTwin(() =>
    db.get<{ s: string }>(
      `UPDATE jobs SET status = CASE WHEN $3 THEN 'error' ELSE ${OPEN_OR_REPLACED} END,
              error_message = $4, locked_by = NULL, deadline_at = NULL, updated_at = NOW(),
              due_at = NOW() + make_interval(secs => $5)
        WHERE id = $1 AND locked_by = $2 AND status = 'running' RETURNING COALESCE(dedupe_key, id::text) AS s`,
      [a.id, a.locked_by, final, error.slice(0, 2000), waitTimeSec],
    ),
  );
}
/** If the attempt does not count, the number of attempts stays as it was before claiming.
 * `waiting`: the job has not failed; admin shows it as waiting. */
export function setMoved(
  db: DbInterface,
  a: Claim,
  final: boolean,
  dueAt: Date,
  reason: string,
  counts: boolean,
): Promise<State> {
  return againAtTwin(() =>
    db.get<{ s: string }>(
      `UPDATE jobs SET status = CASE WHEN $3 THEN 'error' ELSE ${OPEN_OR_REPLACED} END,
              waiting = NOT $3, error_message = $4, due_at = $5, locked_by = NULL, deadline_at = NULL,
              attempts = CASE WHEN $6 THEN attempts ELSE GREATEST(attempts - 1, 0) END, updated_at = NOW()
        WHERE id = $1 AND locked_by = $2 AND status = 'running' RETURNING COALESCE(dedupe_key, id::text) AS s`,
      [a.id, a.locked_by, final, reason.slice(0, 2000), dueAt, counts],
    ),
  );
}
type Querier = Pick<import('pg').ClientBase, 'query'>;

export async function holdProcessLock(c: Querier, process: string): Promise<void> {
  await c.query('SELECT pg_advisory_lock($1, hashtext($2))', [LOCKS.JOB_PROCESS, process]);
}

/** Claims of other processes whose lock is free: the process no longer lives
 * (the lock ends with its connection). The attempt counts as after a deadline.
 * @returns returned jobs */
export async function giveOrphanedBack(c: Querier, process: string): Promise<number> {
  const { rows } = await c.query<{ p: string }>(
    `SELECT DISTINCT split_part(locked_by, '/', 1) AS p FROM jobs
      WHERE status = 'running' AND locked_by LIKE '%/%' AND split_part(locked_by, '/', 1) <> $1`,
    [process],
  );
  let n = 0;
  for (const { p } of rows) {
    if (!(await attemptsKeyLock(c, LOCKS.JOB_PROCESS, p))) continue;
    try {
      const back = () =>
        c.query(
          `UPDATE jobs SET status = ${OPEN_OR_REPLACED}, locked_by = NULL, deadline_at = NULL,
                  due_at = NOW(), updated_at = NOW()
            WHERE status = 'running' AND split_part(locked_by, '/', 1) = $1 AND locked_by LIKE '%/%'`,
          [p],
        );
      n += (await againAtTwin(back)).rowCount ?? 0;
    } finally {
      await giveKeyLockFree(c, LOCKS.JOB_PROCESS, p);
    }
  }
  return n;
}

/** The attempt does not count. */
export async function giveBack(db: DbInterface, a: Claim): Promise<void> {
  await againAtTwin(() =>
    db.run(
      `UPDATE jobs SET status = ${OPEN_OR_REPLACED}, attempts = GREATEST(attempts - 1, 0), locked_by = NULL,
              deadline_at = NULL, due_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND locked_by = $2 AND status = 'running'`,
      [a.id, a.locked_by],
    ),
  );
}
export async function cleanCompletedOn(db: DbInterface): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_jobs_clean_completed() AS n'))?.n ?? 0;
}
export async function readPause(db: DbInterface, kind: JobKind): Promise<Pause | null> {
  return (
    (await db.get<Columns<'job_pauses', 'type' | 'until_at' | 'reason' | 'level'>>(
      'SELECT type, until_at, reason, level FROM job_pauses WHERE type = $1',
      [kind],
    )) ?? null
  );
}
/** `level` counts repeated throttling (Cloudflare). */
export async function pauseKind(
  db: DbInterface,
  kind: JobKind,
  until: Date,
  reason: string,
  level?: number,
): Promise<void> {
  await db.run(
    `INSERT INTO job_pauses (type, until_at, reason, level) VALUES ($1, $2, $3, COALESCE($4, 0))
     ON CONFLICT (type) DO UPDATE SET until_at = EXCLUDED.until_at, reason = EXCLUDED.reason,
       level = COALESCE($4, job_pauses.level)`,
    [kind, until, reason, level ?? null],
  );
}
export async function deletePause(db: DbInterface, kind: JobKind): Promise<void> {
  await db.run('DELETE FROM job_pauses WHERE type = $1', [kind]);
}
/** A running one stops at its next sign of life. Administrators only: the function checks the secret. */
export async function setAborted(db: DbInterface, id: string): Promise<JobRow | null> {
  const row = await db.get<RawRow>('SELECT * FROM sys_job_abort($1, $2)', [requestSecret(), id]);
  return row ? asRow(row) : null;
}
export async function placeAgainOne(db: DbInterface, id: string): Promise<boolean> {
  return (await db.get<{ ok: boolean }>('SELECT sys_job_retry($1, $2) AS ok', [requestSecret(), id]))?.ok === true;
}
/** A scheduled appointment stays. */
export async function emptyKind(db: DbInterface, kind: JobKind): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_job_kind_empty($1, $2) AS n', [requestSecret(), kind]))?.n ?? 0;
}
export async function makeDue(db: DbInterface, kind: JobKind, key?: string): Promise<number> {
  return (await db.get<{ n: number }>('SELECT sys_job_kind_due($1, $2) AS n', [kind, key ?? null]))?.n ?? 0;
}
export function statusNumbers(db: DbInterface, kind: JobKind) {
  return db.all<{ status: JobStatus; n: number }>('SELECT * FROM sys_job_kind_status($1)', [kind]);
}
/** The role as it is now, not as at queuing time. */
export function accountRole(db: DbInterface, l: JobsReadContract, uid: number) {
  return db.get<{ is_admin: boolean }>(`SELECT is_admin FROM ${l.ACCOUNTS} k WHERE id = $1`, [uid]);
}
export const JOB_CHANNEL = 'auftraege';
export const JOB_STATUS_CHANNEL = 'job_status';
const COLUMNS = 'id, type, payload, user_id, dedupe_key, status, attempts, max_attempts, locked_by, error_message';
/** The identifier does not always come from the database as text; to the outside it is. */
type RawRow = Omit<JobRow, 'id'> & { id: unknown };
const asRow = (row: RawRow): JobRow => ({ ...row, id: String(row.id) });

export async function setDueDate(db: DbInterface, key: string, dueFrom: Date): Promise<void> {
  await db.get('SELECT sys_job_due_at($1, $2)', [key, dueFrom]);
}

export async function pullAppointmentBefore(
  db: DbInterface,
  key: string,
  seconds: number,
  payload: object,
): Promise<boolean> {
  return (
    (
      await db.get<{ ok: boolean }>('SELECT sys_job_pull_appointment($1, $2, $3) AS ok', [
        key,
        seconds,
        JSON.stringify(payload),
      ])
    )?.ok === true
  );
}

export async function runningKind(db: DbInterface, kind: string): Promise<boolean> {
  return (await db.get<{ yes: boolean }>('SELECT sys_job_kind_running($1) AS yes', [kind]))?.yes === true;
}

/** The highest counter `feld` of the payload among the waiting jobs of this key. */
export async function highestCounter(db: DbInterface, key: string, field: string): Promise<number> {
  return (await db.get<{ v: number }>('SELECT sys_job_highest_counter($1, $2) AS v', [key, field]))?.v ?? 0;
}

/** An already open job with the same key is rescheduled, not duplicated. */
export async function writeResubmission(
  db: DbInterface,
  kind: string,
  key: string,
  payload: object,
  o: { dueFrom: Date; error: string; maxAttempts: number },
): Promise<void> {
  await db.get('SELECT sys_job_resubmit($1, $2, $3, $4, $5, $6)', [
    kind,
    key,
    JSON.stringify(payload),
    o.dueFrom,
    o.error,
    o.maxAttempts,
  ]);
}

export async function openDelete(db: DbInterface, key: string): Promise<void> {
  await db.get('SELECT sys_job_open_delete($1)', [key]);
}
