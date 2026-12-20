/** POST /api/v2/outbox/batch — the app's offline outbox in one request instead of one per waiting edit. Each item
 * runs as the single request it stands for: the same contract checks, handler, If-Match and Idempotency-Key. */
import type { Request } from 'express';
import { accessGuards } from '../../src/account/http';
import {
  checkedPathArgs,
  contractRouter,
  versionOfTag,
  type ContractRequest,
} from '../../src/http/contractRouter';
import { handleRouteError, sendError } from '../../src/http/httpResponse';
import { idempotentItem, type ItemAnswer } from '../../src/idempotency/http';
import { keyForRequest, routeFor, type Key } from '../../src/contract';
import { notRetryable } from '../../src/contract/base';
import type { ErrorCode, ErrorKind } from '../../src/infra/errorTexts';
import type { Services } from '../../src/services';

/** The routes the outbox sends; any other path in a batch is refused, never dispatched. */
export const OUTBOX_ROUTES = [
  'POST /api/v2/sets',
  'PUT /api/v2/sets/:setNumber',
  'POST /api/v2/wanted',
  'DELETE /api/v2/wanted/:setNumber/:condition',
  'POST /api/v2/parts',
  'PUT /api/v2/parts/:partNumber/:colorId',
  'DELETE /api/v2/parts/:partNumber/:colorId',
  'POST /api/v2/minifigs',
  'PUT /api/v2/minifigs/:figNumber',
  'DELETE /api/v2/minifigs/:figNumber',
] as const satisfies readonly Key[];
export type OutboxKey = (typeof OUTBOX_ROUTES)[number];

/** Each handler as its router registers it; index.ts hands them over, so routes do not import each other. */
export type OutboxOperations = { [K in OutboxKey]: (req: ContractRequest<K>) => Promise<object> };

type Item = ContractRequest<'POST /api/v2/outbox/batch'>['input']['items'][number];

/** Collects what sendError/handleRouteError would have sent, as the item's answer. */
function capture(): { target: Parameters<typeof handleRouteError>[0]; answer: () => ItemAnswer } {
  let answer: ItemAnswer = { status: 500, body: null };
  const target = {
    headersSent: false,
    status: (status: number) => ({
      json: (body: unknown) => {
        answer = { status, body };
        return body;
      },
    }),
  };
  return { target, answer: () => answer };
}

function refusal(req: Request, kind: ErrorKind, code: ErrorCode, vars?: Record<string, string | number>): ItemAnswer {
  const c = capture();
  sendError(req, c.target, kind, code, vars);
  return c.answer();
}

/** The path's placeholders by the route's pattern; the pattern matched already (keyForRequest). */
function placeholders(key: string, pathname: string): Record<string, string> {
  const pattern = key.split(' ')[1]?.split('/') ?? [];
  const parts = pathname.split('/');
  const out: Record<string, string> = {};
  pattern.forEach((p, i) => {
    if (p.startsWith(':')) out[p.slice(1)] = decodeURIComponent(parts[i] ?? '');
  });
  return out;
}

/** The checked sub-request: on the batch request's prototype, so account, language and headers are the same. */
function subRequest(req: Request, key: OutboxKey, item: Item, url: URL): Request | ItemAnswer {
  const route = routeFor(key);
  if (!route || notRetryable(route)) return refusal(req, 'invalid', 'input_invalid', { field: 'path' });
  const path = checkedPathArgs(placeholders(key, url.pathname));
  if (!('args' in path)) return refusal(req, 'invalid', path.id ? 'id_invalid' : 'input_invalid', { field: path.field });
  const query = route.query ? route.query.safeParse(Object.fromEntries(url.searchParams)) : null;
  if (query && !query.success) return refusal(req, 'invalid', 'input_invalid', { field: 'query' });
  const input = (route.input ?? null)?.safeParse(item.body ?? {});
  if (input && !input.success) {
    const first = input.error.issues[0];
    return refusal(req, 'invalid', 'input_invalid', { field: (first?.path ?? []).join('.').slice(0, 40) || '$' });
  }
  let ifMatch: string | null = null;
  if (route.precondition && item.if_match !== undefined) {
    ifMatch = versionOfTag(item.if_match);
    if (ifMatch === null) return refusal(req, 'invalid', 'precondition_invalid');
  }
  return Object.assign(Object.create(req) as Request, {
    input: input?.data ?? {},
    queryArgs: query?.data ?? {},
    pathArgs: path.args,
    ifMatch,
  });
}

async function runItem(
  d: Pick<Services, 'idempotency'>,
  req: ContractRequest<'POST /api/v2/outbox/batch'>,
  operations: OutboxOperations,
  item: Item,
): Promise<ItemAnswer> {
  const url = new URL(item.path, 'http://outbox.invalid');
  const key = keyForRequest(item.method, url.pathname);
  if (!key || !(OUTBOX_ROUTES as readonly string[]).includes(key))
    return refusal(req, 'invalid', 'input_invalid', { field: 'path' });
  const sub = subRequest(req, key as OutboxKey, item, url);
  if (!('apiUser' in sub)) return sub;
  const operation = operations[key as OutboxKey] as (r: never) => Promise<object>;
  return idempotentItem(
    d.idempotency,
    req.apiUser.user_id,
    item.key,
    // As the single request's fingerprint: its original URL (path and query) and its body.
    { method: item.method, path: url.pathname + url.search, body: item.body ?? {}, isAdmin: req.apiUser.is_admin === true },
    (kind, code) => refusal(req, kind, code),
    async () => {
      try {
        return { status: 200, body: { success: true, ...(await operation(sub as never)) } };
      } catch (e) {
        const c = capture();
        handleRouteError(c.target, e, undefined, req);
        return c.answer();
      }
    },
  );
}

export function buildOutboxRouter(
  d: Pick<Services, 'idempotency' | 'account' | 'login' | 'accesses'>,
  operations: OutboxOperations,
) {
  const router = contractRouter('/api/v2', accessGuards(d));
  // One after another: an item may build on the one before it (a set, then its quantity).
  router.endpoint('POST /api/v2/outbox/batch', async req => {
    const results: Array<ItemAnswer & { key: string }> = [];
    for (const item of req.input.items) results.push({ key: item.key, ...(await runItem(d, req, operations, item)) });
    return { results };
  });
  return router;
}
