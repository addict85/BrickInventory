/** The error messages in ONE place, in both languages: the route knows
 * the requester's language, the service does not. */
import { log } from './log';
import { DE } from '../i18n/errorMessagesDe';
import { EN } from '../i18n/errorMessagesEn';
import { FR } from '../i18n/errorMessagesFr';
import { IT } from '../i18n/errorMessagesIt';

/** The UI languages of both clients; anything else a request or setting names reads English. */
export const LANGUAGES = ['de', 'en', 'fr', 'it'] as const;
export type Language = (typeof LANGUAGES)[number];
export const asLanguage = (value: unknown): Language =>
  (LANGUAGES as readonly unknown[]).includes(value) ? (value as Language) : 'en';

// The catalogs are per language (errorMessagesDe.ts, errorMessagesEn.ts); the English one is typed
// against the German keys, so both always name the same codes.
export const ERRORS = DE;
const CATALOG: Record<Language, Record<ErrorCode, string>> = { de: DE, en: EN, fr: FR, it: IT };

export type ErrorCode = keyof typeof ERRORS;

/** From Accept-Language: of the languages we have the one with the highest weight (q, 1 without one), among equal
 * ones the first listed. q=0 means "not this one"; without a match English. */
export function responseLanguage(req: { headers?: Record<string, unknown> } | undefined): Language {
  let best: { code: string; weight: number } | null = null;
  for (const part of String(req?.headers?.['accept-language'] || '').split(',')) {
    // Split and trimmed apart: one expression for both takes quadratic time on a header full of blanks.
    const [tag = '', ...parameters] = part
      .toLowerCase()
      .split(';')
      .map(p => p.trim());
    const code = tag.split('-')[0] ?? '';
    if (!(LANGUAGES as readonly string[]).includes(code)) continue;
    const q = parameters.find(p => p.startsWith('q='));
    const weight = q === undefined ? 1 : Number(q.slice(2));
    if (weight > (best?.weight ?? 0)) best = { code, weight };
  }
  return asLanguage(best?.code);
}

/** What went wrong, in domain terms. Which HTTP status belongs to it is only known by
 * src/http/errorKind.ts: services also run in the job process and in scripts. */
export type ErrorKind =
  | 'invalid'
  | 'not_signed_in'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'too_large'
  | 'unsupported_type'
  | 'request_timeout'
  | 'gone'
  | 'unprocessable'
  | 'too_many'
  | 'storage_full'
  | 'internal'
  | 'upstream'
  | 'unavailable'
  | 'upstream_timeout'
  | 'misdirected'
  | 'upgrade_required';

/** Kind and code travel along; the sentence is only created in the response in the
 * requester's language. */
export class DomainError extends Error {
  /** `extra`: fields the response carries next to code and error (e.g. `waitSeconds`). */
  constructor(
    readonly kind: ErrorKind,
    readonly code: ErrorCode,
    readonly vars?: Record<string, string | number>,
    readonly extra?: Record<string, unknown>,
  ) {
    super(errorText(code, 'de', vars));
    this.name = 'DomainError';
  }
}

/** Two concurrent creations (23505) are a user input, not a
 * server error; everything else propagates unchanged. */
export function asDuplicate(code: ErrorCode): (e: unknown) => never {
  return (e: unknown) => {
    if ((e as { code?: unknown } | null)?.code === '23505') throw new DomainError('conflict', code);
    throw e;
  };
}

/** Like asDuplicate, but with a result instead of a refusal: a concurrent
 * winner is an outcome of the flow there, not an error. */
export function duplicateAs<T>(value: T): (e: unknown) => T {
  return (e: unknown) => {
    if ((e as { code?: unknown } | null)?.code === '23505') return value;
    throw e;
  };
}

/** Aborts the service with a reason the route names to the requester. */
export function failDomain(kind: ErrorKind, code: ErrorCode, vars?: Record<string, string | number>): never {
  throw new DomainError(kind, code, vars);
}

/** A read path found nothing: 404 with the code that says what is missing. */
export function notFound(code: ErrorCode = 'not_found', vars?: Record<string, string | number>): never {
  throw new DomainError('not_found', code, vars);
}

/** For callbacks like multer's fileFilter that pass an error instead of throwing it. */
export function fileError(kind: ErrorKind, code: ErrorCode, vars?: Record<string, string | number>): Error {
  return new DomainError(kind, code, vars);
}

export function errorText(code: ErrorCode, language: Language = 'de', vars?: Record<string, string | number>): string {
  // An error message must not crash itself: a missing entry passes through
  // as a code in plaintext and tells the log what is missing.
  if (!(code in DE)) {
    log.error(`[error-texts] unknown error code: ${String(code)}`);
    return String(code);
  }
  let text: string = CATALOG[language]?.[code] || DE[code];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(String(v));
  }
  return text;
}
