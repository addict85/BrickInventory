/** The HTTP side of the API contract: router, validation, types of req/res; src/contract does not know Express. */
import express from 'express';
import type { z } from 'zod';
import type { Request, Response, NextFunction } from 'express';
import type { AppConfig } from '../infra/config';
import { routeFor, type AccessOf, type Key, type ResponseBody, type Input, type Query } from '../contract';
import { unknownFields } from '../contract/unknownFields';
import { FLAT_INPUT, ErrorBody, PATH, type Access, type PathOf, type Route } from '../contract/base';
import { LARGEST_ID, idValue } from '../infra/validate';
import { handleRouteError, sendError } from './httpResponse';
import { bodyProofHolds } from './bodyDigest';
import { answerConditionally } from './conditionalList';
import { revalidates, REVALIDATE } from './cachePolicy';
import { legacyHeaders } from '../contract/legacy';
import { appApiLevel } from './apiVersion';
import { log } from '../infra/log';
import { counter } from '../infra/metrics';
import { logAndContinue } from '../infra/error';

/** The type of `res` in a route: tsc reports where the response deviates from the contract. */
export type Reply<K extends Key> = [ResponseBody<K>] extends [never]
  ? Response
  : Response<ResponseBody<K> | z.input<typeof ErrorBody>>;
/** The type of `req` in a route: `input`, `queryArgs` and `pathArgs` as the contract checked them;
 * `ifMatch` the version from If-Match on a `precondition` route, else null. */
export type ContractRequest<K extends Key, R extends Request = AuthedRequest> = R & {
  input: Input<K>;
  queryArgs: Query<K>;
  pathArgs: PathOf<K>;
  ifMatch: string | null;
};
/** If-Match for a service: the version and who asks, whose view the 409 shows. */
export function ifMatchOf(req: { ifMatch: string | null; apiUser: { user_id: number } }) {
  return req.ifMatch === null ? null : { expected: req.ifMatch, viewerId: req.apiUser.user_id };
}
/** The same for a `public` route: nobody has to be signed in. */
export type OpenRequest<K extends Key> = ContractRequest<K, Request>;

/** A query value is a text: repeated (?a=1&a=2) it becomes a list, and
 * `.trim()` or a regex on it would mistake the type. */
const QUERY_AT_MOST = 4000;

/** Immediately before the route: it gets query and body as the schema converts them
 * (req.queryArgs, req.input), never raw. */
const IDS = new Set(['id']);
type Checked = { input: unknown; queryArgs: unknown; pathArgs: Record<string, unknown>; ifMatch: string | null };

/** An entity tag as RFC 9110 writes it ("42", W/"42") or the bare number older notes used. */
const VERSION_TAG = /^(?:W\/)?"?(\d{1,19})"?$/;

/** Only routes that promise a precondition read the header; elsewhere it is ignored, as HTTP allows. */
function preconditionOk(route: Route, req: Request, res: Response, checked: Checked): boolean {
  checked.ifMatch = null;
  const raw = route.precondition ? req.get('If-Match') : undefined;
  if (raw === undefined) return true;
  const version = versionOfTag(raw);
  if (version === null) {
    sendError(req, res, 'invalid', 'precondition_invalid');
    return false;
  }
  checked.ifMatch = version;
  return true;
}

/** The version an If-Match names, or null when it is no entity tag of one (also for the outbox batch). */
export function versionOfTag(raw: string): string | null {
  return VERSION_TAG.exec(raw.trim())?.[1] ?? null;
}

/** Path arguments as the router checks them, by the names in PATH only; otherwise the first name that fails. */
export function checkedPathArgs(
  params: Record<string, unknown>,
): { args: Record<string, unknown> } | { field: string; id: boolean } {
  const args = Object.create(null) as Record<string, unknown>;
  for (const [name, schema] of Object.entries(PATH as Record<string, z.ZodType>)) {
    if (!Object.hasOwn(params, name)) continue;
    const r = schema.safeParse(params[name]);
    if (!r.success) return { field: name, id: IDS.has(name) };
    args[name] = r.data;
  }
  const unknownParam = Object.keys(params).find(name => !Object.hasOwn(PATH, name));
  return unknownParam ? { field: unknownParam.slice(0, 40), id: false } : { args };
}

/** Each step sends its own error and then answers false. */
function queryTextsOk(req: Request, res: Response): boolean {
  for (const [name, value] of Object.entries(req.query ?? {}))
    if (typeof value !== 'string' || value.length > QUERY_AT_MOST) {
      sendError(req, res, 'invalid', 'input_invalid', { field: name.slice(0, 40) });
      return false;
    }
  return true;
}

/** Writing only happens under names from PATH, never under one from the request. */
function pathArgsOk(req: Request, res: Response, checked: Checked): boolean {
  const r = checkedPathArgs(req.params ?? {});
  if ('args' in r) {
    checked.pathArgs = r.args;
    return true;
  }
  if (r.id) sendError(req, res, 'invalid', 'id_invalid');
  else sendError(req, res, 'invalid', 'input_invalid', { field: r.field });
  return false;
}

function queryArgsOk(route: Route, req: Request, res: Response, checked: Checked): boolean {
  if (!route.query) {
    checked.queryArgs = {};
    return true;
  }
  const q = route.query.safeParse(req.query ?? {});
  if (!q.success) {
    reportDeviation(req, res, q.error);
    return false;
  }
  checked.queryArgs = q.data;
  return true;
}

function validateInput(route: Route, req: Request, res: Response, next: NextFunction): void {
  const checked = req as unknown as Checked;
  if (
    !queryTextsOk(req, res) ||
    !pathArgsOk(req, res, checked) ||
    !queryArgsOk(route, req, res, checked) ||
    !preconditionOk(route, req, res, checked)
  )
    return;
  checked.input = {};
  if (!route.input && (route.form || req.method === 'GET')) {
    next();
    return;
  }
  const r = (route.input ?? FLAT_INPUT).safeParse(req.body ?? {});
  if (!r.success) {
    reportDeviation(req, res, r.error);
    return;
  }
  checked.input = r.data;
  next();
}

/** The validators from validate.ts report their own error, an unknown field its code. */
function reportDeviation(req: Request, res: Response, error: z.ZodError): void {
  const first = error.issues[0];
  const own = (first as { params?: { error?: unknown } } | undefined)?.params?.error;
  if (own) {
    handleRouteError(res, own, 400, req);
    return;
  }
  if (first?.code === 'unrecognized_keys') {
    sendError(req, res, 'invalid', 'field_unknown', {
      field: [...(first.path ?? []), first.keys[0] ?? ''].join('.').slice(0, 40),
    });
    return;
  }
  sendError(req, res, 'invalid', 'input_invalid', { field: (first?.path ?? []).join('.').slice(0, 40) || '$' });
}

/** What a response (and the request behind it) breaks of the contract. */
function contractErrors(req: Request, status: number, key: string, body: unknown): string[] {
  const route = status < 300 && req.route ? routeFor(key) : undefined;
  const error: string[] = [];
  const check = (part: string, schema: import('zod').ZodType | undefined, value: unknown) => {
    const r = schema?.safeParse(value);
    if (r && !r.success)
      error.push(...r.error.issues.slice(0, 8).map(i => `${part} ${i.path.join('.') || '$'}: ${i.message}`));
  };
  if (route) {
    // What goes out is checked: a Date only becomes ISO text in res.json.
    const sent = JSON.parse(JSON.stringify(body ?? null));
    check('response', route.response, sent);
    // Strict only here: a field outside the contract would be missing in OpenAPI and the UI's types.
    const extra = !error.length && route.response ? unknownFields(route.response, sent) : [];
    if (extra.length) error.push(`response: not in the contract: ${extra.join(', ')}`);
    if (!route.form) check('request', route.input, req.body ?? {});
  }
  // The error path has a shape too; without a check a 404 without a code went unnoticed.
  if (status >= 400) check('error response', ErrorBody, JSON.parse(JSON.stringify(body ?? null)));
  return error;
}

/** Only in tests (CHECK_CONTRACT=1): a 2xx response outside its schema becomes a 500. In
 * operation every response would cost a pass over whole lists; there sampleContract() checks a share. */
function responseAgainstContract(req: Request, res: Response, next: NextFunction): void {
  if (res.locals.contractChecked) {
    next();
    return;
  }
  res.locals.contractChecked = true;
  const send = res.json.bind(res);
  res.json = (body: unknown) => {
    const key = String(res.locals.contractKey ?? `${req.method} ${req.baseUrl}${req.route?.path ?? ''}`);
    const error = contractErrors(req, res.statusCode, key, body);
    if (!error.length) return send(body);
    log.error(`[contract] ${key}: ${error.join(' | ')}`);
    res.status(500);
    return send({
      success: false,
      error: `API contract violated: ${key}`,
      code: 'contract_violated',
      deviations: error,
    });
  };
  next();
}

const sampled = counter('contract_responses_sampled_total', 'Responses checked against the API contract in operation.');
const mismatches = counter(
  'contract_response_mismatch_total',
  'Sampled responses that deviate from the API contract, by route; the response itself went out unchanged.',
);
const tooLarge = counter(
  'contract_responses_sample_skipped_total',
  'Sampled responses not checked because they exceed the size limit of the sample check.',
);
/** One log line per route and window: a broken list route answering many sampled requests stays one line. */
const LOG_WINDOW_MS = 10 * 60_000;
/** The check copies and walks the whole body on the event loop: a list of thousands of sets would hold it
 * for tens of milliseconds. Such a response is skipped (and counted); the small ones carry the sample. */
const SAMPLE_MAX_CHARS = 256 * 1024;

/** At most one log line per route and window, the counter sees every deviation. */
function checkSample(
  req: Request,
  answer: { status: number; key: string; body: unknown },
  logged: Map<string, number>,
  now: () => number,
): void {
  const { status, key, body } = answer;
  sampled.inc();
  const error = contractErrors(req, status, key, body);
  if (!error.length) return;
  const route = routeFor(key) ? key : 'unknown';
  mismatches.inc({ route });
  const at = now();
  if (at - (logged.get(route) ?? -Infinity) < LOG_WINDOW_MS) return;
  logged.set(route, at);
  log.warn(`⚠️ [contract] sampled response deviates: ${key}: ${error.join(' | ')}`);
}

/** In operation: a share of the responses is checked after it went out. A deviation is logged and counted,
 * never turned into an error: the client already has its answer, and the check must not cost a request. */
export function sampleContract(
  rate: number,
  random: () => number = Math.random,
  now: () => number = Date.now,
  maxChars = SAMPLE_MAX_CHARS,
) {
  const logged = new Map<string, number>();
  return (req: Request, res: Response, next: NextFunction): void => {
    if (res.locals.contractChecked || random() >= rate) {
      next();
      return;
    }
    res.locals.contractChecked = true;
    const send = res.json.bind(res);
    // res.json() hands its text to res.send(): its length, without serialising the body a second time.
    let chars = 0;
    const sendText = res.send.bind(res);
    res.send = (chunk?: unknown) => {
      if (typeof chunk === 'string') chars = chunk.length;
      return sendText(chunk);
    };
    res.json = (body: unknown) => {
      const result = send(body);
      const status = res.statusCode;
      if (chars > maxChars) {
        tooLarge.inc();
        return result;
      }
      const key = String(res.locals.contractKey ?? `${req.method} ${req.baseUrl}${req.route?.path ?? ''}`);
      setImmediate(() => {
        try {
          checkSample(req, { status, key, body }, logged, now);
        } catch (e) {
          logAndContinue('contract:sample')(e);
        }
      });
      return result;
    };
    next();
  };
}

/** Decided when the router is built, not per request: tests check every response and fail on a
 * deviation; operation checks a sample and only reports (CONTRACT_SAMPLE_PERCENT, 0 switches it off). */
export function checkContract(
  k: Pick<AppConfig, 'checkContract' | 'contractSampleRate'>,
): ((req: Request, res: Response, next: NextFunction) => void) | null {
  if (k.checkContract) return responseAgainstContract;
  return k.contractSampleRate > 0 ? sampleContract(k.contractSampleRate) : null;
}

/** Middleware that guarantees the rest of the chain a narrower request (AuthedRequest behind `login`);
 * `accepts` names the access it enforces, so the router can hold it against the contract. */
export type Guard<R extends Request> = ((req: Request, res: Response, next: NextFunction) => void) & {
  readonly ensures: (r: R) => R;
  readonly accepts: Access;
};
export function guard<R extends Request>(
  accepts: Access,
  f: (req: Request, res: Response, next: NextFunction) => void,
): Guard<R> {
  return Object.assign(f, { ensures: (r: R) => r, accepts });
}
const isGuard = (step: unknown): step is Guard<Request> => typeof step === 'function' && 'accepts' in step;

/** The guards the router puts in front of a `login` or `admin` route; built from the account services
 * (src/account/http/inbox.ts), which this layer does not know. */
export interface AccessGuards {
  readonly login: Guard<AuthedRequest>;
  readonly admin: Guard<AuthedRequest>;
}

function cacheHeaders(req: Request, res: Response, key: string, route: Route): void {
  if (req.method !== 'GET') return;
  if (revalidates(key, route)) {
    res.setHeader('Cache-Control', REVALIDATE);
    answerConditionally(req, res);
  } else if (route.conditional) answerConditionally(req, res);
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** The keys whose path lies under the router's prefix: any other does not compile. */
type KeyBelow<P extends string> = Key extends infer K
  ? K extends `${Method} ${P}/${string}` | `${Method} ${P}`
    ? K
    : never
  : never;
/** What a route returns is put by the router into the envelope `{ success: true, … }`. Only
 * routes whose contract names `success` have one; the others answer themselves. `object`, not
 * `Record<string, unknown>`, for a contract without fields: an interface has no index signature. */
export type Result<K extends Key> =
  ResponseBody<K> extends infer R
    ? [keyof R] extends [never]
      ? [R] extends [never]
        ? never
        : object
      : 'success' extends keyof R
        ? Omit<R, 'success'>
        : never
    : never;
// biome-ignore lint/suspicious/noConfusingVoidType: a route also answers itself (`return sendError(…)`), and that is void.
type ReturnValue<K extends Key> = Result<K> | Response | undefined | void;
/** Fields of a returned object the contract does not name. TypeScript checks surplus fields only on a
 * literal written at the target type; a handler's inferred result or an interface value slips past.
 * An open contract, or a value typed as a record, names no fields to compare. */
type Surplus<K extends Key, T> = T extends Response
  ? never
  : T extends object
    ? [keyof ResponseBody<K>] extends [never]
      ? never
      : string extends keyof T
        ? never
        : Exclude<keyof T, keyof Result<K>>
    : never;
/** T when it names only contract fields, otherwise T with each surplus field turned into an error. */
type FitsContract<K extends Key, T> = [Surplus<K, T>] extends [never]
  ? T
  : T & { [F in Surplus<K, T>]: 'not in the contract' };
/** An event of a stream in the same envelope as the query's response (contract: `event`). */
export const inShell = <T extends object>(data: T) => ({ success: true as const, ...data });

/** Keys of guest routes: their guard depends on the shared view, so the route passes it and the router checks it. */
type GuestKey = { [K in Key]: AccessOf<K> extends 'guest' ? K : never }[Key];
/** What the router's own guard leaves a handler: an account behind `login` and `admin`. */
type GuardedRequest<K extends Key> = AccessOf<K> extends 'login' | 'admin' ? AuthedRequest : Request;

type Handler<K extends Key, R extends Request, T extends ReturnValue<K> = ReturnValue<K>> = (
  req: ContractRequest<K, R>,
  res: Reply<K>,
) => FitsContract<K, T> | Promise<FitsContract<K, T>>;
type IntermediateStep = (req: Request, res: Response, next: NextFunction) => unknown;

interface ContractRoutes<P extends string> {
  readonly prefix: P;
  /** Registers the route of the contract key: method, path, types and guard come from it.
   * A guest route names its guest guard first, and the route gets its request type. */
  endpoint<K extends KeyBelow<P> & GuestKey, R extends Request, T extends ReturnValue<K>>(
    key: K,
    w: Guard<R>,
    ...steps: [...IntermediateStep[], Handler<K, R, T>]
  ): ContractRouter<P>;
  endpoint<K extends Exclude<KeyBelow<P>, GuestKey>, T extends ReturnValue<K>>(
    key: K,
    ...steps: [...IntermediateStep[], Handler<K, GuardedRequest<K>, T>]
  ): ContractRouter<P>;
  /** Mounts a router with the same or a longer prefix. */
  attachOne<Q extends `${P}${string}`>(kind: ContractRouter<Q>): ContractRouter<P>;
}
/** Like express.Router, but routes only via `endpoint`: a path without a contract key does not compile. */
export type ContractRouter<P extends string> = Omit<
  express.Router,
  'get' | 'post' | 'put' | 'patch' | 'delete' | 'route'
> &
  express.RequestHandler &
  ContractRoutes<P>;

/** A router under a different prefix than that of its keys: its routes would be
 * reachable under a path the contract does not know. */
class WrongMounted extends Error {
  constructor(prefix: string, basis: string) {
    super(`contract router for ${prefix} is mounted under ${basis || '/'}`);
  }
}

/** A `stepUp` route that answers success without deciding forgot its guard: 500 instead. */
function refuseUndecidedStepUp(key: string, res: Response): void {
  res.locals.stepUp = null;
  const send = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode >= 400 || res.locals.stepUp) return send(body);
    log.error(`[step-up] ${key} answered without deciding the step-up`);
    res.status(500);
    return send({ success: false, error: `step-up undecided: ${key}`, code: 'contract_violated' });
  };
}

/** The guard of the route's `access`, first in its chain: no route depends on a guard mounted before it.
 * A guard passed by hand must be the guest guard of a `guest` route; any other would contradict the contract. */
function guardSteps(key: string, route: Route, steps: unknown[], guards: AccessGuards | null): unknown[] {
  const own = steps.find(isGuard);
  if (route.access === 'guest') {
    if (!isGuard(steps[0]) || steps[0].accepts !== 'guest')
      throw new Error(`${key}: a guest route names its guest guard first`);
    return [];
  }
  if (own) throw new Error(`${key}: the router applies the guard of access '${route.access}', the route names its own`);
  if (route.access === 'public') return [];
  if (!guards) throw new Error(`${key}: access '${route.access}' needs the router's guards`);
  return [guards[route.access]];
}

/** Checks inputs; the response check (checkContract) sits in front of the routers where the app mounts them.
 * `guards` may be null for a router of `public` and `guest` routes only. */
export function contractRouter<P extends string>(
  prefix: P,
  guards: AccessGuards | null,
  o: { largeIds?: boolean } = {},
): ContractRouter<P> {
  // As in the contract: a different spelling is a different route (404), not the same one without an entry.
  const router = express.Router({ caseSensitive: true });
  // A path ID that is too large would otherwise come out of PostgreSQL as a 500; jobs count in bigint (largeIds).
  const atMost = o.largeIds ? Number.MAX_SAFE_INTEGER : LARGEST_ID;
  for (const name of IDS) {
    router.param(name, (req, res, next, value) =>
      idValue(value, atMost) === null ? sendError(req, res, 'invalid', 'id_invalid') : next(),
    );
  }
  const mount = (method: string, path: string, steps: unknown[]) =>
    (router as unknown as Record<string, (p: string, ...s: unknown[]) => unknown>)[method.toLowerCase()]?.(
      path,
      ...steps,
    );
  return Object.assign(router, {
    prefix,
    endpoint(key: string, ...steps: unknown[]) {
      const route = routeFor(key);
      const [method = '', path = ''] = key.split(' ');
      if (!route || !(path === prefix || path.startsWith(`${prefix}/`)))
        throw new Error(`${key} is not in the contract under ${prefix}`);
      const handler = steps.pop() as (req: Request, res: Response) => unknown;
      const legacy = route.legacy;
      if (legacy) legacyHeaders(legacy, null);
      const guarded = guardSteps(key, route, steps, guards);
      // As the last step before the route: responses from login and throttle (401, 429) stay.
      mount(method, path.slice(prefix.length) || '/', [
        ...guarded,
        ...steps,
        (req: Request, res: Response, next: NextFunction) => {
          if (req.baseUrl.toLowerCase() !== prefix.toLowerCase()) throw new WrongMounted(prefix, req.baseUrl);
          res.locals.contractKey = key;
          // If the step guard at the entrance (res.locals.step set) assigned this route to a different
          // brand than Express did, its approval does not apply: closed instead of open.
          if (route.step && res.locals.step !== undefined && res.locals.step !== route.step)
            return sendError(req, res, 'forbidden', 'step_approval_required');
          if (route.stepUp) refuseUndecidedStepUp(key, res);
          validateInput(route, req, res, next);
        },
        async (req: Request, res: Response) => {
          // The last line for the request proof: by now every body the route reads has been read.
          if (bodyProofHolds(req) !== true) return sendError(req, res, 'not_signed_in', 'request_proof_invalid');
          cacheHeaders(req, res, key, route);
          const sunset = legacy && legacyHeaders(legacy, appApiLevel(req));
          if (sunset) res.set(sunset);
          const r = await handler(req, res);
          if (r === undefined || r === res || res.headersSent) return;
          res.json({ success: true, ...(r as object) });
        },
      ]);
      return router;
    },
    attachOne(kind: ContractRouter<string>) {
      if (!kind.prefix.startsWith(prefix)) throw new WrongMounted(kind.prefix, prefix);
      const rest = kind.prefix.slice(prefix.length);
      if (rest) router.use(rest, kind);
      else router.use(kind);
      return router;
    },
  }) as unknown as ContractRouter<P>;
}
