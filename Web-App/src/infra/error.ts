// Domain-free and without Express: db/, clients/ and every service report via this.
// How an error becomes an HTTP response is in httpResponse.ts.
import { ERRORS, errorText, responseLanguage, type ErrorCode } from './errorTexts';
import { transactionOfPath } from './accountContext';
import { log } from './log';

/** Replacement for `.catch(() => {})`: the step should not make the request fail,
 * but leave a trace.
 * @param context short origin information, e.g. 'parts:image_local' */
export function logAndContinue(context: string) {
  return (e: unknown) => continueDespiteError(context, e);
}

function continueDespiteError(context: string, e: unknown) {
  checkFallbackInTransaction(context, e);
  logWarning(context, e);
}

function logWarning(context: string, e: unknown) {
  const raw = e instanceof Error && e.stack ? e.stack : (e as { message?: unknown } | null)?.message || e;
  log.warn(`[continue-despite-error] ${context}: ${String(raw)}`);
}

/** With a substitute value, where the caller keeps computing. */
export function reportAndDeliver<T>(context: string, fallback: T) {
  return (e: unknown): T => {
    continueDespiteError(context, e);
    return fallback;
  };
}

/** After an error PostgreSQL refuses further commands (25P02), and a substitute would hide the cause:
 * database errors always propagate, others in tests; in production they are reported loudly. */
export function checkFallbackInTransaction(context: string, e: unknown): void {
  const tx = transactionOfPath();
  if (!tx?.spoils(e)) return;
  if (isDatabaseError(e)) throw e;
  if (tx.strict) throw new Error(`fallback value inside a transaction (${context}): ${errorMessage(e)}`, { cause: e });
  log.error(`[fallback-in-transaction] ${context}: ${errorMessage(e)}`);
}

/** An error of the server (pg.DatabaseError) carries SQLSTATE and severity. */
function isDatabaseError(e: unknown): boolean {
  const c = errorCode(e);
  return !!c && /^[0-9A-Z]{5}$/.test(c) && typeof (e as { severity?: unknown }).severity === 'string';
}

/** An already missing file is the goal, not an error. */
export function withoutMissingFile(context: string): (e: unknown) => void;
export function withoutMissingFile<T>(context: string, fallback: T): (e: unknown) => T;
export function withoutMissingFile<T>(context: string, fallback?: T) {
  return (e: unknown): T | undefined => {
    if (errorCode(e) !== 'ENOENT') continueDespiteError(context, e);
    return fallback;
  };
}

/** Only the log: whoever reports and then decides themselves delivers no substitute. */
export function reportError(context: string, e: unknown) {
  logWarning(context, e);
}

// Not only Error gets thrown; otherwise "Error: undefined". Technical detail like the messages it
// passes on (logs, a job's error_message): the UI shows its own sentence beside it (job-list.js errorShort).
export function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  const m = e && typeof e === 'object' ? (e as { message?: unknown }).message : undefined;
  if (typeof m === 'string' && m) return m;
  if (e === null || e === undefined) return 'unknown error';
  // `String([])` is empty; otherwise "Error: " would stand there with nothing after it.
  return String(e) || 'unknown error';
}

export function errorCode(e: unknown): string | undefined {
  const c = (e as { code?: unknown } | null | undefined)?.code;
  return typeof c === 'string' || typeof c === 'number' ? String(c) : undefined;
}

/** No connection of the pool became free in time, or the database did not take one: nothing ran yet, and the
 * same request succeeds once the others are through. pg-pool names it only by these texts. */
export function noConnection(e: unknown): boolean {
  const text = errorMessage(e);
  return (
    text === 'timeout exceeded when trying to connect' || text === 'Connection terminated due to connection timeout'
  );
}

/** split() always delivers a first element; TypeScript does not know that. */
export function textBefore(s: string, separator: string): string {
  return s.split(separator)[0] ?? '';
}

/** For a job that answers in a stored language: takes the place of the request in publicError(). */
export const speaking = (language: unknown) => ({ headers: { 'accept-language': language } });

/** The closing line of a stream that failed: its headers are out, so the refusal travels as data. */
export function failedRow(e: unknown, context: string, req?: { headers?: Record<string, unknown> }) {
  return { success: false as const, ...publicError(e, context, req) };
}

/** For streams and bulk reports without a status code: a domain error names code and
 * sentence, everything else (SQL, file paths, third-party APIs) only the log. */
export function publicError(
  e: unknown,
  context: string,
  req?: { headers?: Record<string, unknown> },
): { error: string; code: ErrorCode } {
  const code = errorCode(e);
  if (code && code in ERRORS) {
    return {
      code: code as ErrorCode,
      error: errorText(
        code as ErrorCode,
        responseLanguage(req),
        (e as { vars?: Record<string, string | number> }).vars,
      ),
    };
  }
  reportError(context, e);
  return { code: 'internal_error', error: errorText('internal_error', responseLanguage(req)) };
}
