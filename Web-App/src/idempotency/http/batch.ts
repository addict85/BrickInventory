/** The app's outbox batch (POST /api/v2/outbox/batch): each item runs as the single request it stands for, with
 * the route's contract checks, its handler, If-Match and its own Idempotency-Key; its answer is what that request
 * would have answered. Here, not in the route, because answering errors per item is the HTTP layer's job. */
import type { Request } from 'express';
import { checkedPathArgs, versionOfTag, type ContractRequest } from '../../http/contractRouter';
import { handleRouteError, sendError } from '../../http/httpResponse';
import { keyForRequest, routeFor } from '../../contract';
import { notRetryable } from '../../contract/base';
import type { ErrorCode, ErrorKind } from '../../infra/errorTexts';
import type { IdempotencyServices } from '../area';
import { idempotentItem, type ItemAnswer } from './batchItem';

/** Each allowed route's handler by its contract key, as its router registers it. */
export type BatchOperations = Record<string, (req: never) => Promise<object>>;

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

/** The version an If-Match names; null without one, undefined for a tag that names none. */
function precondition(route: NonNullable<ReturnType<typeof routeFor>>, item: Item): string | null | undefined {
  if (!route.precondition || item.if_match === undefined) return null;
  return versionOfTag(item.if_match) ?? undefined;
}

function issueField(first: { path?: PropertyKey[] } | undefined): string {
  return (first?.path ?? []).join('.').slice(0, 40) || '$';
}

/** The checked sub-request: on the batch request's prototype, so account, language and headers are the same. */
function subRequest(req: Request, key: string, item: Item, url: URL): { sub: Request } | { refused: ItemAnswer } {
  const refuse = (code: ErrorCode, vars?: Record<string, string>) => ({ refused: refusal(req, 'invalid', code, vars) });
  const route = routeFor(key);
  if (!route || notRetryable(route)) return refuse('input_invalid', { field: 'path' });
  const path = checkedPathArgs(placeholders(key, url.pathname));
  if (!('args' in path)) return refuse(path.id ? 'id_invalid' : 'input_invalid', { field: path.field });
  const query = route.query ? route.query.safeParse(Object.fromEntries(url.searchParams)) : null;
  if (query && !query.success) return refuse('input_invalid', { field: 'query' });
  const input = route.input?.safeParse(item.body ?? {});
  if (input && !input.success) return refuse('input_invalid', { field: issueField(input.error.issues[0]) });
  const ifMatch = precondition(route, item);
  if (ifMatch === undefined) return refuse('precondition_invalid');
  const sub = Object.assign(Object.create(req) as Request, {
    input: input?.data ?? {},
    queryArgs: query?.data ?? {},
    pathArgs: path.args,
    ifMatch,
  });
  return { sub };
}

async function runItem(
  d: IdempotencyServices,
  req: ContractRequest<'POST /api/v2/outbox/batch'>,
  operations: BatchOperations,
  item: Item,
): Promise<ItemAnswer> {
  const url = new URL(item.path, 'http://outbox.invalid');
  const key = keyForRequest(item.method, url.pathname);
  const operation = key ? operations[key] : undefined;
  if (!key || !operation) return refusal(req, 'invalid', 'input_invalid', { field: 'path' });
  const checked = subRequest(req, key, item, url);
  if ('refused' in checked) return checked.refused;
  const sub = checked.sub;
  return idempotentItem(
    d,
    req.apiUser.user_id,
    item.key,
    // As the single request's fingerprint: its original URL (path and query) and its body (none on a DELETE).
    {
      method: item.method,
      path: url.pathname + url.search,
      body: item.body ?? null,
      isAdmin: req.apiUser.is_admin === true,
    },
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

/** Runs the batch's items one after another: an item may build on the one before it (a set, then its quantity).
 * Only routes in [operations] are dispatched; any other path is refused per item. */
export async function runBatch(
  d: IdempotencyServices,
  req: ContractRequest<'POST /api/v2/outbox/batch'>,
  operations: BatchOperations,
): Promise<Array<ItemAnswer & { key: string }>> {
  const results: Array<ItemAnswer & { key: string }> = [];
  for (const item of req.input.items) results.push({ key: item.key, ...(await runItem(d, req, operations, item)) });
  return results;
}
