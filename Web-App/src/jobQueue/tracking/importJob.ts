import { reportError, logAndContinue } from '../../infra/error';
import { errorText, responseLanguage, type ErrorCode, type Language } from '../../infra/errorTexts';

/** ONE row per account, so that all UIs show the same bar. */

import type { JobsContext } from '../context';
import { signal } from '../../infra/event';
/** An account's state has been rewritten, in this or another process; the payload names the account. */
const IMPORT_STATE = signal('csv_import_progress');

/** `isWarning` separates "did not work" from "is a note"; otherwise
 * every note would appear as an error. */
export type ImportResult = {
  success?: boolean;
  isWarning?: boolean;
  vars?: Record<string, string | number>;
  [k: string]: unknown;
};

type ImportJob =
  | {
      status?: string | null;
      total?: number | null;
      done?: number | null;
      current?: string | null;
      error?: string | null;
      results?: ImportResult[] | null;
      updated_at?: Date | string | null;
    }
  | null
  | undefined;

export function buildJobStatus(
  job: ImportJob,
  req?: { headers?: Record<string, unknown> },
  language: Language = responseLanguage(req),
) {
  if (!job?.status) {
    return { success: false, code: 'no_import_running', error: errorText('no_import_running', language) };
  }
  const results = (Array.isArray(job.results) ? job.results : []).map((r: ImportResult) =>
    r.code ? { ...r, error: errorText(r.code as ErrorCode, language, r.vars) } : r,
  );
  // A set the catalog does not know is booked but worth a warning: green would mean "all known".
  const ok = results.filter((r: ImportResult) => r.success && !r.catalog_pending).length;
  const err = results.filter((r: ImportResult) => !r.success && !r.isWarning).length;
  const warn = results.filter(
    (r: ImportResult) => (!r.success && r.isWarning) || (r.success && r.catalog_pending),
  ).length;
  return {
    success: true,
    status: job.status,
    total: job.total || 0,
    done: job.done || 0,
    current: job.current || null,
    ok,
    err,
    warn,
    results,
    error: job.error || null,
    ...(job.updated_at ? { finished_at: new Date(job.updated_at).toISOString() } : {}),
  };
}

/** The streams re-read the state themselves; if the signal gets lost, their catch-up tick fetches it. */
export async function emitJobStatus(k: JobsContext, userId: number) {
  await IMPORT_STATE.report(k.db.notification, String(userId)).catch(logAndContinue('import-job:notify'));
}

/** @internal only tests read it */
export const ORPHANED_MIN = 10;

export async function jobGet(k: JobsContext, userId: number) {
  await k.importState.markOrphaned(userId, errorText('import_interrupted', 'de'), ORPHANED_MIN);
  const row = await k.importState.importState(userId);
  if (!row) return null;
  return { ...row, results: row.results || [] };
}

export async function jobSet(k: JobsContext, userId: number, fields: Record<string, unknown>) {
  await k.importState.writeImportStatus(userId, fields);
}

/** With `run` only the import whose identifier is still registered writes;
 * a superseded run stops at the return. */
export async function jobUpdate(
  k: JobsContext,
  userId: number,
  fields: Record<string, unknown>,
  run?: string,
): Promise<boolean> {
  if (!fields || !Object.keys(fields).length) return true;
  const n = await k.importState.changeImportStatus(userId, fields, run);
  return !run || n > 0;
}

/** After a restart even if the row was marked as orphaned;
 * aborted or superseded it stays (then: null). */
export async function setImportProgress(
  k: JobsContext,
  userId: number,
  run: string,
): Promise<{ results: ImportResult[]; current: string | null } | null> {
  const row = await k.importState.setRunProgress(userId, run);
  return row ? { results: Array.isArray(row.results) ? row.results : [], current: row.current ?? null } : null;
}

// ── Imports other than CSV register here instead of writing to the table themselves.

const REPORT_GAP_MS = 300;

/** `false` if a job is already RUNNING: the bar stays with the one that came
 * first; the import runs anyway. */
export async function startJob(
  k: JobsContext,
  userId: number,
  details: { total: number; current?: string | null },
): Promise<boolean> {
  // If reading fails, nothing is started: overwriting a foreign import when in doubt
  // is the more expensive mistake.
  const running = await jobGet(k, userId).catch(e => {
    reportError('import-job:read-state', e);
    return { status: 'running' };
  });
  if (running && (running.status === 'running' || running.status === 'pending')) return false;
  await jobSet(k, userId, {
    status: 'running',
    total: details.total,
    done: 0,
    current: details.current ?? null,
    results: JSON.stringify([]),
    error: null,
    started_at: k.clock.date().toISOString(),
  });
  await emitJobStatus(k, userId);
  return true;
}

const reported = (k: JobsContext) => k.compartments.slot('importReported', () => new Map<number, number>());

/** Throttled, so that a fast import does not write every row to the database. */
export async function reportJob(
  k: JobsContext,
  userId: number,
  details: { done: number; total?: number; current?: string | null },
  unconditional = false,
): Promise<void> {
  const now = k.clock.now();
  const _lastly = reported(k);
  if (!unconditional && now - (_lastly.get(userId) ?? 0) < REPORT_GAP_MS) return;
  _lastly.set(userId, now);
  await jobUpdate(k, userId, {
    done: details.done,
    ...(details.total !== undefined ? { total: details.total } : {}),
    ...(details.current !== undefined ? { current: details.current } : {}),
  });
  await emitJobStatus(k, userId);
}

// Results per item, otherwise the bar shows "0 ok"; open remains an outcome of its own (warn).
export async function finishJob(
  k: JobsContext,
  userId: number,
  details: { ok: number; warn?: number; error: number; done: number; aborted?: boolean },
  rows?: ImportResult[],
): Promise<void> {
  const results = rows ?? [
    ...Array.from({ length: details.ok }, () => ({ success: true })),
    ...Array.from({ length: details.warn ?? 0 }, () => ({ success: false, isWarning: true })),
    ...Array.from({ length: details.error }, () => ({ success: false })),
  ];
  await jobUpdate(k, userId, {
    status: details.aborted ? 'cancelled' : 'done',
    current: null,
    done: details.done,
    results: JSON.stringify(results),
  });
  reported(k).delete(userId);
  await emitJobStatus(k, userId);
}

// Without this question the bar would have a cross that lies; a missing row also means aborted.
export async function isAborted(k: JobsContext, userId: number): Promise<boolean> {
  const state = await jobGet(k, userId).catch(e => {
    reportError('import-job:check-abort', e);
    return null;
  });
  return state?.status !== 'running';
}

/** Wakes when a process wrote an account's state; returns the unsubscribe. */
export function onImportStatus(k: JobsContext, f: (account?: string) => void): () => void {
  return IMPORT_STATE.listen(k.db.notification, f);
}
