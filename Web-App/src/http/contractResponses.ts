// Responses against the contract: every one in tests, a sample in operation.

import type { z } from 'zod';
import type { Request, Response, NextFunction } from 'express';
import type { AppConfig } from '../infra/config';
import { routeFor } from '../contract';
import { unknownFields } from '../contract/unknownFields';
import { ErrorBody } from '../contract/base';
import { handleRouteError, sendError } from './httpResponse';
import { log } from '../infra/log';
import { counter } from '../infra/metrics';
import { logAndContinue } from '../infra/error';

/** The validators from validate.ts report their own error, an unknown field its code. */
export function reportDeviation(req: Request, res: Response, error: z.ZodError): void {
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
 * never turned into an error: the client already has its answer, and the check must not cost a request.
 * @internal only tests read it */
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
  config: Pick<AppConfig, 'checkContract' | 'contractSampleRate'>,
): ((req: Request, res: Response, next: NextFunction) => void) | null {
  if (config.checkContract) return responseAgainstContract;
  return config.contractSampleRate > 0 ? sampleContract(config.contractSampleRate) : null;
}
