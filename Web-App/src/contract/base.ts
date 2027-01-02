/** Responses are open (an added field breaks no client, the app ignores unknown keys); inputs and
 * queries are closed, so a mistyped field is a 400 instead of ignored. */
import { z } from 'zod';
import { ERRORS, type ErrorCode as Code } from '../infra/errorTexts';
import type { Legacy } from './legacy';

/** `public`: the route checks what it needs itself; `guest`: a share's guest session; `login`: a session
 * or app token; `admin`: an administrator's, on an app only with the device's release. */
export type Access = 'public' | 'guest' | 'login' | 'admin';

export interface Route {
  /** Mandatory, so a new route states who reaches it instead of inheriting it from a router or a list. */
  access: Access;
  /** The body of a 2xx response. If missing, the response is not JSON (`kind`). */
  response?: z.ZodType;
  /** The body (for `form` the text fields); the route reads `req.input`. */
  input?: z.ZodType;
  /** The query (?…); the route reads `req.queryArgs`. */
  query?: z.ZodType;
  /** Responses that are not JSON: file, event stream or CSV. */
  kind?: 'pdf' | 'file' | 'stream' | 'csv' | 'zip';
  /** For `stream`: one event (data: JSON); the UI reads it via stream() in js/generic/api.js. */
  event?: z.ZodType;
  /** The request is a form with a file (multipart). */
  form?: true;
  /** The response carries an access, code or plaintext: it is never stored. */
  secret?: true;
  /** An app token needs the device key's approval; on the contract, so it binds the route, not a path. */
  step?: 'voucher' | 'second_factor';
  /** A step needing a fresh proof (src/account/http/stepUp.ts); `password` and `code` name its
   * fields, `code` only where the body already uses `code` for something else. */
  stepUp?: { password: string; code?: string };
  /** The list is short by nature (one set, one time span); otherwise PAGE. */
  small?: true;
  /** A list the app keeps offline: the 200 carries an ETag of its body, and an `If-None-Match` naming it gets
   * 304 without one, so an unchanged page costs neither the transfer nor the device's decoding and writing. */
  conditional?: true;
  /** The route takes `If-Match` with the entry's `version` (req.ifMatch); a stale one is a 409 with
   * this body, so an offline edit cannot silently overwrite a newer one (editConflict). */
  precondition?: z.ZodType;
  /** Who calls the route, when not both apps: a function only one app has (setup, device key), or `ops`
   * for monitoring and the operator's scripts. scripts/generate/contract-usage.js holds it against the clients' code. */
  clients?: readonly Client[];
  /** Kept only for released clients; the text says what replaces it and when it goes. No client may call it. */
  deprecated?: string;
  /** The compat.json entry of a route or answer kept for old clients: its responses carry Deprecation and Sunset. */
  legacy?: Legacy;
  /** Reached through an address the server puts into a response (a guest's instruction PDF), so no client
   * spells it and the usage check cannot see it. */
  linked?: true;
}

/** The callers a route can name besides the two apps' default. */
export type Client = 'web' | 'android' | 'ops';

/** Routes only one app or the operator calls, by why; shared/api-usage.json shows who really does. */
export const CALLERS = {
  /** Server settings, setup, accounts and monitoring are administered in the web app. */
  webAdministration: ['web'],
  /** Links in mails (confirm, reset, approve, lock) open the web app. */
  webMailLink: ['web'],
  /** The web app shows the sign-in QR code that the app scans (appDevice). */
  webQrPairing: ['web'],
  /** Browser sessions; the app manages its accesses through /settings/tokens. */
  webSessions: ['web'],
  /** One entry, where the app reads the whole list into its offline store. */
  webSingleRead: ['web'],
  /** A function only the web app offers so far. */
  webFeature: ['web'],
  /** Device key, token rotation, QR sign-in and the offline outbox: nothing a browser has. */
  appDevice: ['android'],
  /** A function only the app offers so far (the camera's lookup among them). */
  appFeature: ['android'],
  /** What changed since the app's offline copy, instead of every page again; the web app holds no copy. */
  appOfflineSync: ['android'],
  /** Numbers the app reads on their own that the web app takes from the list or detail routes. */
  appOwnRead: ['android'],
  /** Compose health checks, the operator's scripts and diagnostics. */
  operator: ['ops'],
  /** Health also gives administrators the release on the "More" page; the shell names none. */
  operatorAndAdministration: ['ops', 'web'],
  /** The guest page seals a share for the app link; the app takes it back (src/shares/handoff.ts). */
  shareHandoffPage: ['web'],
  shareHandoffApp: ['android'],
} as const satisfies Record<string, readonly Client[]>;

/** Idempotency never repeats secret or stepped-up responses: a repeat would skip the proof. */
export function notRetryable(route: Route | undefined): boolean {
  return !!(route?.secret || route?.stepUp);
}

export const whole = z.number().int();

/** A duplicate field from the time before unified money: stays for older apps, dropped with API version 3. */
// compat: contract-outdated-fields
export const outdated = <T extends z.ZodType>(s: T, insteadOf: string) =>
  s.meta({ deprecated: true, description: `deprecated, dropped with API version 3; use ${insteadOf} instead` });
/** Percent as text ("12.3"); the number is in pnl_percent. */
export const PERCENT_TEXT = outdated(z.string().nullable().optional(), 'pnl_percent');

const inPath = (pattern: RegExp) => z.string().regex(pattern);
/** Digits become a number; contractRouter sets the upper bound per router (int4 or bigint). */
const idInPath = inPath(/^\d{1,15}$/)
  .transform(Number)
  .pipe(z.number().int().min(1));
const numberInPath = inPath(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
/** Every path parameter, by name: checkInput checks it, the route reads `req.pathArgs`. */
export const PATH = {
  setNumber: numberInPath,
  partNumber: numberInPath,
  figNumber: numberInPath,
  colorId: inPath(/^\d{1,6}$/).transform(Number),
  id: idInPath,
  jobId: inPath(/^\d{10,16}-[a-z0-9]{4,12}$/),
  condition: inPath(/^[NUnu]$/).transform(v => v.toUpperCase() as 'N' | 'U'),
  kind: inPath(/^[a-z_]{1,40}$/),
  // Exactly the identifier from GET /settings/tokens: a prefix would match several accesses.
  tokenId: inPath(/^[0-9a-f]{16}$/),
  // The digest from GET /settings/sessions, never the session id or its stored hash.
  sessionId: inPath(/^[0-9a-f]{32}$/),
  barcode: inPath(/^[A-Za-z0-9-]{1,64}$/),
} as const;
type Names<P extends string> = P extends `${string}/:${infer N}/${infer R}`
  ? N | Names<`/${R}`>
  : P extends `${string}/:${infer N}`
    ? N
    : never;
export type PathOf<K extends string> = { [N in Names<K> & keyof typeof PATH]: z.output<(typeof PATH)[N]> };
/** ISO text on the wire; the brand is type-only, so a route may still hold a Date. */
export const time = z.string().brand<'Zeit'>();
type Time = z.output<typeof time>;
/** Without the open objects' index signature, which no interface has and which hides typos. */
export type Wire<T> = T extends Time
  ? string | Date
  : T extends readonly (infer E)[]
    ? Wire<E>[]
    : T extends object
      ? { [K in keyof T as string extends K ? never : K]: Wire<T[K]> }
      : T;

/** Every error response (src/infra/errorTexts.ts): the apps decide by the
 * code, the sentence is only for humans. */
export const ErrorBody = z.looseObject({
  success: z.literal(false),
  error: z.string().min(1),
  code: z.string().regex(/^[a-z][a-z0-9_]*$/),
});

/** A component of its own, because the app branches on the codes (contract-kotlin.test.js keeps both
 * lists together); the runtime check keeps the pattern, since codes outside the table are sent too. */
export const ErrorCode = z.enum(Object.keys(ERRORS) as [Code, ...Code[]]);

export const Success = z.looseObject({ success: z.literal(true) });

/** The 409 of a stale `If-Match`: the entry as it stands now, so the client can show both sides
 * without a second request; null when it no longer exists. */
export const editConflict = <T extends z.ZodType>(current: T) => ErrorBody.extend({ current: current.nullable() });

const factorFields = {
  code: z
    .union([z.string().max(64), z.number()])
    .nullable()
    .optional(),
  passkey: z.record(z.string(), z.unknown()).nullable().optional(),
};
type Confirmation<P extends string, C extends string> = { [K in P]: z.ZodOptional<z.ZodNullable<z.ZodString>> } & {
  [K in C]: typeof factorFields.code;
} & { passkey: typeof factorFields.passkey };
/** The password and factor fields older clients still send: accepted so that their
 * requests stay valid, but never checked, since a login is enough (docs/SECURITY-DESIGN.md). */
// compat: contract-outdated-fields
export function legacyConfirmation<
  F extends z.ZodRawShape = Record<never, z.ZodType>,
  const P extends string = 'password',
  const C extends string = 'code',
>(fields: F = {} as F, password: P = 'password' as P, code: C = 'code' as C) {
  // null as missing: the app sends every field of its request, even an empty one.
  const extra = {
    [password]: z.string().max(1024).nullable().optional(),
    [code]: factorFields.code,
    passkey: factorFields.passkey,
  };
  return { input: z.strictObject({ ...fields, ...(extra as Confirmation<P, C>) }) };
}

/** Marker and input from one hand: the guard reads exactly these fields. */
export function stepUpProof<
  F extends z.ZodRawShape = Record<never, z.ZodType>,
  const P extends string = 'password',
  const C extends string = 'code',
>(fields: F = {} as F, password: P = 'password' as P, code: C = 'code' as C) {
  // Typed wide on purpose: `satisfies Route` would otherwise infer C from `code?: string` as string.
  const names: { password: string; code?: string } =
    code === 'code' ? { password } : { password, code: code as string };
  return { stepUp: names, ...legacyConfirmation(fields, password, code) };
}

/** As stepUpProof() for a form with a file: its fields are text, so the passkey's answer comes as JSON. */
export function stepUpProofInForm<const P extends string>(password: P) {
  const { stepUp, input } = stepUpProof({}, password);
  const passkey = z
    .string()
    .max(16_384)
    .transform((text, ctx) => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'is not JSON' });
        return z.NEVER;
      }
    })
    .pipe(factorFields.passkey);
  return { stepUp, form: true as const, input: input.extend({ passkey: passkey.optional() }) };
}

export const SIMPLE = z.union([z.string(), z.number(), z.boolean(), z.null()]);
/** Only simple values and lists: an object ({"$ne":1}) would land as "[object Object]" or slip a check. */
export const FLAT_INPUT = z.record(z.string(), z.union([SIMPLE, z.array(SIMPLE)]));

/** A route without a body: a field sent along would be a misunderstanding. */
export const WITHOUT_BODY = z.strictObject({});

/** A query: every value is a single text and may be missing. */
export function query<T extends Record<string, z.ZodType<unknown, string>>>(fields: T) {
  return z.strictObject(
    Object.fromEntries(Object.entries(fields).map(([k, s]) => [k, s.optional()])) as {
      [K in keyof T]: z.ZodOptional<T[K]>;
    },
  );
}
/** Building blocks of the queries; a number arrives as digits and is passed on as a number. */
export const queryField = {
  number: (max = 1_000_000_000) =>
    z
      .string()
      .regex(/^\d{1,10}$/)
      .transform(Number)
      .pipe(z.number().int().max(max)),
  /** An empty value is no value (null), as sent by an empty select field. */
  numberOrEmpty: z
    .string()
    .regex(/^\d{0,10}$/)
    .transform(v => (v === '' ? null : Number(v))),
  text: (max = 200) => z.string().max(max),
  /** '1' or 'true' is yes — that is how the UI and the app send it. */
  toggle: z.enum(['0', '1', 'true', 'false']).transform(v => v === '1' || v === 'true'),
  /** Which household accounts a list shows (src/household: scopeKind). */
  accounts: z.union([z.enum(['all', 'own', 'subs', '']), z.string().regex(/^\d{1,10}$/)]),
  /** The time a value curve covers; without it everything (`max`). */
  period: z.enum(['week', 'month', 'year', 'max']),
  /** Pieces that came with a set, or those entered by hand; without it both. */
  pieceSource: z.enum(['set', 'manual']),
  /** An account as owner or target; empty means "the own one". */
  account: z.string().regex(/^\d{0,10}$/),
};
/** Counters as whole numbers, by name. */
export const wholes = <K extends string>(...keys: K[]) =>
  Object.fromEntries(keys.map(k => [k, whole])) as Record<K, typeof whole>;
/** Fields added to a route an older app already reads: optional, since a server of an older version sends
 * none of them and the app must still read its answers. */
export const added = <T extends Record<string, z.ZodType>>(shape: T) =>
  Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional()])) as {
    [K in keyof T]: z.ZodOptional<T[K]>;
  };
/** Pages of a long list; without page_size everything (older app versions). */
// compat: contract-outdated-fields
export const PAGE = { page: queryField.number(), page_size: queryField.number() };
/** Keyset pages: `cursor` empty for the first page, then next_cursor of the previous one; `with_total`
 * counts again instead of carrying the first page's total. Older clients keep paging with PAGE. */
export const KEYSET = { cursor: queryField.text(2000), with_total: queryField.toggle };
/** A list that still answers whole to a caller that names neither page_size nor cursor (contractRouter.ts). */
// compat: unpaged-lists
export const WHOLE_LIST: Pick<Route, 'legacy'> = { legacy: { entry: 'unpaged-lists', unpaged: true } };
/** Only with `cursor` in the query: the next page's cursor, null on the last page. */
export const NEXT_CURSOR = { next_cursor: z.string().nullable().optional() };
/** What a page says about the whole list (src/infra/page.ts). */
export const PAGES_DETAIL = { total: whole, page: whole, page_size: whole };
/** An identifier in the body; app and UI send a number or digits, the route reads a number. */
export const IDENTIFIER = z.union([whole, z.string().regex(/^-?\d{1,12}$/)]).transform(Number);
export const TEXT = (max = 200) => z.string().max(max);
/** Lower case counts as upper case; the route reads only 'N', 'U' or ''. */
export const CONDITION = z
  .union([z.enum(['N', 'U', 'n', 'u']), z.literal('')])
  .transform(v => v.toUpperCase() as 'N' | 'U' | '');
/** A text that may be missing; the route then reads ''. */
export const TEXT_OR_EMPTY = (max = 200) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform(v => v ?? '');
export const YES_NO = z.union([z.boolean(), z.literal(0), z.literal(1), z.enum(['0', '1', 'true', 'false'])]);
/** Settings as key and simple value; which ones apply is checked by the route. */
export const SETTINGS = z.record(
  z.string().max(64),
  SIMPLE.transform(v => String(v)),
);

/** An account in owner lists. */
export const AccountName = z.looseObject({ id: whole, username: z.string() });
