// The one path from an error to the HTTP response. Only src/http, the
// areas' HTTP sides and the routes know Express; db/, clients/ and the services
// report via error.ts and domain errors.
import fs from 'node:fs';
import type { Request, Response, NextFunction } from 'express';
import type { ServerResponse } from 'node:http';
import type { AppConfig } from '../infra/config';
import {
  ERRORS,
  DomainError,
  errorText,
  responseLanguage,
  fileError,
  type ErrorKind,
  type ErrorCode,
} from '../infra/errorTexts';
import { errorMessage, noConnection } from '../infra/error';
import { requestContext } from '../infra/accountContext';
import { STATUS_THE_KIND, statusOf } from './errorKind';
import { log } from '../infra/log';

/** The request's identifier (X-Request-Id) in the body as well: a screenshot of the error
 * then leads to its log lines. */
function withRequestId<T extends object>(body: T): T & { request_id?: string } {
  const rid = requestContext.getStore()?.rid;
  return rid ? { ...body, request_id: rid } : body;
}

export interface ErrorTarget {
  headersSent: boolean;
  setHeader?(name: string, value: string): unknown;
  status(code: number): { json(body: unknown): unknown };
}
export interface ErrorSource {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers?: Record<string, unknown>;
}

/** `code` stands next to the sentence so that a client can react without comparing
 * text. The status is chosen by the kind (STATUS_THE_KIND), not by the caller. */
export function sendError(
  req: { headers?: Record<string, unknown> } | undefined,
  res: { status(c: number): { json(b: unknown): unknown } },
  kind: ErrorKind,
  code: ErrorCode,
  vars?: Record<string, string | number>,
): void {
  res
    .status(STATUS_THE_KIND[kind])
    .json(withRequestId({ success: false, error: errorText(code, responseLanguage(req), vars), code }));
}

interface Thrown {
  status?: unknown;
  code?: unknown;
  vars?: Record<string, string | number>;
  stack?: unknown;
  message?: unknown;
}

/** Rejections that only ask for the next step (code, password, device lock, PDF grant): every sign-in
 * with a second factor and every voucher release starts with one. As warnings they buried the real ones. */
const PROMPTS: ReadonlySet<unknown> = new Set([
  'second_factor_required',
  'current_password_required',
  'step_approval_required',
  'pdf_grant_required',
]);

/** The client left before its body had arrived: a closed tab or a lost connection, nobody's mistake. The body
 * parser marks it, multer only says it in a plain error's text (node_modules/multer/lib/make-middleware.js). */
function clientLeft(error: unknown): boolean {
  const e = error as { name?: unknown; type?: unknown; message?: unknown } | null | undefined;
  if (e?.type === 'request.aborted') return true;
  return e?.name === 'Error' && (e.message === 'Request aborted' || e.message === 'Request closed');
}

/** A 4xx is an answer, not a server error: with a stack every wrong input would fill the log
 * and hide the real errors. Only the path says which route it was: one place often serves several. */
function logRouteError(code: number, e: Thrown | null | undefined, error: unknown, req?: ErrorSource): void {
  const missed = missedByContract(error);
  const where = req?.originalUrl || req?.url;
  // Without line breaks: a path or text with a line break would otherwise fake a second log line.
  const request = where ? `${req?.method || '?'} ${String(where).split('?')[0]} `.replace(/\n|\r/g, '') : '';
  if (clientLeft(error)) log.info('[route-abort] %sthe client left before the whole request had arrived', request);
  else if (code >= 500) log.error('[route-error] %s%d:', request, code, e?.stack || e?.message || e);
  // The caller gets a 400, but the cause is a gap in the contract or a wrong statement: only the stack finds it.
  else if (missed) log.error('[route-contract-gap] %s%d:', request, code, missed);
  else if (PROMPTS.has(e?.code)) log.info('[route-prompt] %s%d: %s', request, code, e?.code);
  else log.warn('[route-warning] %s%d: %s', request, code, errorMessage(error).replace(/\n|\r/g, ''));
}

/** As long as the pool waits for a connection itself; by then the calls in front are through. */
const RETRY_NO_CONNECTION_S = 5;

/** @param showInternals only development: there a 5xx carries the exception's text. */
export function handleRouteError(
  res: ErrorTarget,
  error: unknown,
  status?: number,
  req?: ErrorSource,
  showInternals = false,
): void {
  const e = knownError(error) as Thrown | null | undefined;
  const code = status || statusOf(e);
  const isServerError = code >= 500;
  logRouteError(code, e, error, req);
  if (res.headersSent) return;
  // Clients and proxies then ask again by themselves instead of showing a fault.
  if (noConnection(error)) res.setHeader?.('Retry-After', String(RETRY_NO_CONNECTION_S));
  // Helpers throw the REASON (code); only here does it become a sentence in the
  // requester's language.
  if (typeof e?.code === 'string' && e.code in ERRORS) {
    res.status(code).json(
      withRequestId({
        ...(e instanceof DomainError ? e.extra : undefined),
        success: false,
        code: e.code,
        error: errorText(e.code as ErrorCode, responseLanguage(req), e.vars),
      }),
    );
    return;
  }
  // A library's text names parsers, paths or bytes; it stays in the log.
  if (!isServerError) {
    const fallback: ErrorCode = code === 404 ? 'not_found' : code === 413 ? 'request_too_large' : 'request_invalid';
    res
      .status(code)
      .json(withRequestId({ success: false, code: fallback, error: errorText(fallback, responseLanguage(req)) }));
    return;
  }
  // Every error response carries a code so that the apps do not guess from the sentence.
  // Only development sees the exception's text; in production it names internals.
  const message = showInternals ? errorMessage(e) : errorText('internal_error', responseLanguage(req));
  res.status(code).json(withRequestId({ success: false, code: 'internal_error', error: message }));
}

/** SQLSTATE of the integrity rules → response. The log still names the violated rule. */
const DB_RULES: Record<string, [ErrorCode, ErrorKind]> = {
  '22003': ['value_invalid', 'invalid'], // numeric_value_out_of_range
  '22021': ['value_invalid', 'invalid'], // character_not_in_repertoire, a NUL in a text
  '22P05': ['value_invalid', 'invalid'], // untranslatable_character, a NUL inside jsonb
  '22P02': ['value_invalid', 'invalid'], // invalid_text_representation
  '23502': ['value_invalid', 'invalid'], // not_null_violation
  '23514': ['value_invalid', 'invalid'], // check_violation
  '23505': ['already_exists', 'conflict'], // unique_violation
  '23503': ['reference_missing', 'conflict'], // foreign_key_violation
};

/** Of a rejected value the stack and the violated rule, or null. An already existing or missing row (23505, 23503) is
 * an everyday race and stays a line. Never `detail`: PostgreSQL puts the row's values into it. */
function missedByContract(error: unknown): string | null {
  const e = error as {
    code?: unknown;
    stack?: unknown;
    table?: unknown;
    column?: unknown;
    constraint?: unknown;
  } | null;
  if (typeof e?.code !== 'string' || !Object.hasOwn(DB_RULES, e.code) || DB_RULES[e.code]![1] !== 'invalid')
    return null;
  const rule = [e.table, e.column, e.constraint].filter(Boolean).join(' ');
  // The message quotes the rejected input; the logger writes its line breaks as ⏎, so it cannot fake a line.
  return `${e.code}${rule ? ` (${rule})` : ''} ${String(e.stack ?? errorMessage(error))}`;
}

/** What the form parser says about a form that breaks off or is none: plain errors without a code, so the texts are
 * the only mark. One it words differently after an update stays a 500 in the log, never a silent success. */
const FORM_BROKEN = new Set([
  'Multipart: Boundary not found',
  'Malformed part header',
  'Unexpected end of form',
  'Unexpected end of file',
  'Malformed content type',
  'Missing Content-Type',
]);

/** Without a status a file that is too large would look like a server error; here it
 * becomes 413 or 400 with a code, and an exhausted pool 503. */
function knownError<T>(e: T): T | Error {
  if (noConnection(e)) return fileError('unavailable', 'server_busy');
  const m = e as { name?: unknown; code?: unknown; type?: unknown } | null;
  // Errors of the body parser: its text names parser and character position.
  if (m?.type === 'entity.parse.failed') return fileError('invalid', 'request_json_invalid');
  // Second line behind the contract: what only fails at a database rule
  // is a wrong input or a race, not a server error.
  if (typeof m?.code === 'string' && m.code in DB_RULES) {
    const [code, kind] = DB_RULES[m.code]!;
    return fileError(kind, code);
  }
  if (m?.type === 'entity.too.large') return fileError('too_large', 'request_too_large');
  if (clientLeft(e)) return fileError('invalid', 'request_unreadable');
  if (typeof m?.type === 'string' && /^(charset|encoding)\.unsupported$|^entity\.verify\.failed$/.test(m.type))
    return fileError('invalid', 'request_unreadable');
  if (e instanceof Error && FORM_BROKEN.has(e.message)) return fileError('invalid', 'upload_invalid');
  if (m?.name !== 'MulterError') return e;
  const tooLarge = m.code === 'LIMIT_FILE_SIZE';
  return fileError(tooLarge ? 'too_large' : 'invalid', tooLarge ? 'file_too_large' : 'upload_invalid');
}

// Express 5 also delivers placeholders as an array; joined with / instead of a comma.
export function pathParam(req: { params: Record<string, string | string[] | undefined> }, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? value.join('/') : (value ?? '');
}

/** The segments of a placeholder `*name` without empty ones. */
export function pathSegments(req: { params: Record<string, string | string[] | undefined> }, name: string): string[] {
  const value = req.params[name];
  return (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);
}

/** Express 5 also passes rejected promises here; a try/catch per route
 * is not needed. */
export function errorResponse(config: Pick<AppConfig, 'operation'>) {
  const showInternals = !config.operation;
  return (e: unknown, req: Request, res: Response, _next: NextFunction): void =>
    handleRouteError(res, e, undefined, req, showInternals);
}

/** Behind all routes under /api: a typo in the path gets the same
 * error shape as any other response, not the index.html. */
export function unknownApiPath(req: Request, res: Response): void {
  sendError(req, res, 'not_found', 'not_found');
}

/** @param req only for the message's language; without it German. */
export function streamFileToResponse(
  res: ServerResponse,
  filePath: string,
  onEnd?: () => void,
  req?: { headers?: Record<string, unknown> },
) {
  const stream = fs.createReadStream(filePath);
  stream.on('error', (e: NodeJS.ErrnoException) => {
    log.error(`[stream] ${filePath}: ${e?.code || e?.message}`);
    if (!res.headersSent) {
      // Do not rely on Express methods: the helper also runs on a bare
      // http response.
      if ('status' in res && typeof res.status === 'function')
        sendError(req, res as Response, 'not_found', 'file_not_available');
      else {
        res.statusCode = 404;
        res.end();
      }
    } else {
      res.end();
    }
    stream.destroy();
  });
  if (onEnd) stream.on('end', onEnd);
  stream.pipe(res);
  return stream;
}
