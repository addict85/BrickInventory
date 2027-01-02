/** The one way outside. A throw from a response callback is an
 * uncaughtException and ends the server; that is why only this file calls
 * https.get and https.request, and every error becomes a rejection here. */
import https from 'node:https';
import { PassThrough, type Readable } from 'node:stream';
import type { IncomingHttpHeaders, IncomingMessage, ClientRequest } from 'node:http';
import { hostAllowed, nextRedirect, REDIRECT_LIMIT } from './externalAddresses';
import { publicLookup } from './targetAddress';
import { counter, histogram } from './metrics';

const externalCalls = counter(
  'external_requests_total',
  'Requests to external services by host and outcome (status class or error reason).',
);
const externalTime = histogram('external_request_duration_seconds', 'Time to the response head, by host.');

/** Only a host of the call's own list becomes a label: a foreign one comes from outside and is unbounded. */
function measured<T extends FetchHeader>(url: string, o: FetchOptions, p: Promise<T>): Promise<T> {
  const start = process.hrtime.bigint();
  let host = 'other';
  try {
    const h = new URL(url).host;
    if (o.hosts.includes(h)) host = h;
  } catch {
    host = 'invalid';
  }
  const record = (outcome: string) => {
    externalCalls.inc({ host, outcome });
    externalTime.observe({ host }, Number(process.hrtime.bigint() - start) / 1e9);
  };
  return p.then(
    r => {
      record(`${Math.floor(r.status / 100)}xx`);
      return r;
    },
    (e: unknown) => {
      record(e instanceof FetchError ? e.reason : 'network');
      throw e;
    },
  );
}

export type FetchReason = 'address' | 'redirect' | 'too-large' | 'time_limit' | 'network' | 'aborted';

export class FetchError extends Error {
  readonly reason: FetchReason;
  /** As in clients/fetchError.ts: a retry can succeed. */
  readonly isTransient: boolean;
  constructor(reason: FetchReason, text: string, cause?: unknown) {
    super(text, cause === undefined ? undefined : { cause: cause });
    this.name = 'FetchError';
    this.reason = reason;
    this.isTransient = reason === 'time_limit' || reason === 'network';
  }
}

export interface FetchOptions {
  /** Applies to the first address and to every hop. */
  hosts: readonly string[];
  maxBytes: number;
  /** Total deadline from the first hop to the last byte. */
  timeoutMs: number;
  headers?: Record<string, string>;
  redirects?: number;
  /** Keeps connections open (image proxy); the pooled agent checks the target like every request. */
  keepAlive?: boolean;
  /** POST follows no redirect: a 303 would mean GET, a 307 would pass the body on. */
  method?: 'GET' | 'POST';
  bodyText?: string;
  /** A job that gets aborted also ends its fetch including the body. */
  signal?: AbortSignal;
}

/** Limited so a wall of tiles does not open any number of TLS connections; IPv4, because requests
 * without an IPv6 route would otherwise run silently until the deadline. */
let pool: https.Agent | null = null;
const keepAlivePool = () =>
  (pool ??= new https.Agent({
    keepAlive: true,
    maxSockets: 32,
    maxFreeSockets: 16,
    timeout: 30_000,
    family: 4,
    lookup: publicLookup,
  }));

interface FetchHeader {
  status: number;
  head: IncomingHttpHeaders;
  /** The address after all redirects. */
  url: string;
}

export interface FetchResponse extends FetchHeader {
  body: Buffer;
}

export interface FetchStream extends FetchHeader {
  /** The body, limited to maxBytes; beyond that it ends with FetchError. */
  stream(): Readable;
  discard(): void;
}

const REDIRECT = new Set([301, 302, 303, 307, 308]);
/** Without the query part: a service may carry a key there, and error texts end up in the log. */
function addressShort(u: string): string {
  try {
    const x = new URL(u);
    return (x.origin + x.pathname).slice(0, 120);
  } catch {
    return '(unreadable address)';
  }
}

/** Foreign response text for the log: single-line and short so that it does not forge lines. */
export function excerpt(text: unknown, n = 120): string {
  return (
    String(text ?? '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: filtering out control characters is the purpose of this spot.
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .slice(0, n)
  );
}

/** Up to here reading a body nobody wants is cheaper than a new TLS connection. */
const DROPPED_BODY_BYTES = 16 * 1024;

interface Run {
  response: IncomingMessage;
  url: string;
  deadline: NodeJS.Timeout;
  abort: (f: FetchError) => void;
}

/** A redirect to follow (or the reason it cannot be followed); null: the response itself counts. */
function redirectHop(
  r: IncomingMessage,
  u: string,
  header: Record<string, string>,
  o: FetchOptions,
  rest: number,
  start: string,
): { next: { url: string; headers: Record<string, string> } } | { error: FetchError } | null {
  const status = r.statusCode ?? 0;
  if (!REDIRECT.has(status) || (o.redirects ?? REDIRECT_LIMIT) <= 0 || (o.method ?? 'GET') !== 'GET') return null;
  if (rest <= 0) return { error: new FetchError('redirect', `too many redirects: ${addressShort(start)}`) };
  const next = nextRedirect(u, r.headers?.location, header, o.hosts);
  if (next) return { next };
  return {
    error: new FetchError(
      'redirect',
      `redirect ${status} cannot be followed (missing, not https or a foreign host): ${addressShort(u)}`,
    ),
  };
}

/** A redirect to follow or a refusal; null for a response to hand on. */
function notTaken(
  r: IncomingMessage,
  u: string,
  header: Record<string, string>,
  o: FetchOptions,
  rest: number,
  start: string,
): ReturnType<typeof redirectHop> {
  const hop = redirectHop(r, u, header, o, rest, start);
  if (hop) return hop;
  if (Number(r.headers?.['content-length']) > o.maxBytes)
    return { error: new FetchError('too-large', `response over ${o.maxBytes} bytes: ${addressShort(u)}`) };
  return null;
}

function openRequest(
  u: string,
  header: Record<string, string>,
  o: FetchOptions,
  atResponse: (r: IncomingMessage) => void,
): ClientRequest {
  // Always publicLookup, also with the pool: an agent of the caller would bring its own resolution
  // and reach private addresses.
  const connection = o.keepAlive ? { agent: keepAlivePool(), lookup: publicLookup } : { lookup: publicLookup };
  return o.method === 'POST'
    ? https.request(u, { method: 'POST', family: 4, headers: header, ...connection }, atResponse)
    : https.get(u, { family: 4, headers: header, ...connection }, atResponse);
}

function requestError(e: Error, u: string): FetchError {
  if (e instanceof FetchError) return e;
  const code = (e as NodeJS.ErrnoException).code;
  return new FetchError(
    code === 'ETARGETLOCKED' ? 'address' : 'network',
    `${code || e.message}: ${addressShort(u)}`,
    e,
  );
}

function run(start: string, o: FetchOptions): Promise<Run> {
  return new Promise((finished, fail) => {
    let req: ClientRequest | null = null;
    let reply: IncomingMessage | null = null;
    let done = false;
    const abort = (f: FetchError) => {
      clearTimeout(deadline);
      if (!done) {
        done = true;
        fail(f);
      }
      reply?.destroy?.(f);
      req?.destroy?.();
    };
    const deadline = setTimeout(
      () => abort(new FetchError('time_limit', `time limit ${o.timeoutMs} ms: ${addressShort(start)}`)),
      o.timeoutMs,
    );
    deadline.unref?.();
    const atAbort = () => abort(new FetchError('aborted', `aborted: ${addressShort(start)}`, o.signal?.reason));
    if (o.signal?.aborted) return atAbort();
    o.signal?.addEventListener('abort', atAbort, { once: true });

    const follow = (u: string, header: Record<string, string>, rest: number) => {
      if (!u.startsWith('https://') || !hostAllowed(u, o.hosts))
        return abort(new FetchError('address', `address not allowed: ${addressShort(u)}`));
      try {
        const atResponse = (r: IncomingMessage) => {
          if (done) {
            r.destroy?.();
            return;
          }
          const step = notTaken(r, u, header, o, rest, start);
          if (step) {
            // Nobody reads this body, and nothing would bound it: the connection goes, the next hop opens its own.
            r.destroy?.();
            return 'error' in step ? abort(step.error) : follow(step.next.url, step.next.headers, rest - 1);
          }
          reply = r;
          done = true;
          finished({ response: r, url: u, deadline, abort });
        };
        req = openRequest(u, header, o, atResponse);
        req.on('error', (e: Error) => abort(requestError(e, u)));
        if (o.method === 'POST') req.end(o.bodyText);
      } catch (e) {
        abort(new FetchError('address', `fetch not possible: ${addressShort(u)}`, e));
      }
    };
    follow(start, o.headers ?? {}, o.redirects ?? REDIRECT_LIMIT);
  });
}

/** A short error page is read out so the pool can use the connection again, under the same deadline; any other body
 * could go on without end, so its connection is closed. */
function dropResponse(r: IncomingMessage, deadline: NodeJS.Timeout): void {
  const length = r.headers?.['content-length'];
  const short = r.statusCode === 304 || (length !== undefined && Number(length) <= DROPPED_BODY_BYTES);
  r.once?.('close', () => clearTimeout(deadline));
  if (short) r.resume?.();
  else r.destroy?.();
}

/** Whole response into memory — for API responses and small images. */
export function fetchHttps(url: string, o: FetchOptions): Promise<FetchResponse> {
  return measured(url, o, fetchWhole(url, o));
}

async function fetchWhole(url: string, o: FetchOptions): Promise<FetchResponse> {
  const { response: r, url: end, deadline, abort } = await run(url, o);
  return new Promise((finished, fail) => {
    const parts: Buffer[] = [];
    let n = 0,
      from = false;
    const error = (f: FetchError) => {
      if (!from) {
        from = true;
        fail(f);
      }
      abort(f);
    };
    r.on('data', (d: Buffer | string) => {
      const b = typeof d === 'string' ? Buffer.from(d) : d;
      n += b.length;
      if (n > o.maxBytes)
        return error(new FetchError('too-large', `response over ${o.maxBytes} bytes: ${addressShort(end)}`));
      parts.push(b);
    });
    r.on('end', () => {
      clearTimeout(deadline);
      if (!from) {
        from = true;
        finished({ status: r.statusCode ?? 0, head: r.headers ?? {}, url: end, body: Buffer.concat(parts) });
      }
    });
    r.on('error', (e: Error) =>
      error(e instanceof FetchError ? e : new FetchError('network', `${e.message}: ${addressShort(end)}`, e)),
    );
  });
}

/** Only the head; the body as a limited stream — for files and the image proxy. */
export function openHttps(url: string, o: FetchOptions): Promise<FetchStream> {
  return measured(url, o, openLimited(url, o));
}

async function openLimited(url: string, o: FetchOptions): Promise<FetchStream> {
  const { response: r, url: end, deadline, abort } = await run(url, o);
  return {
    status: r.statusCode ?? 0,
    head: r.headers ?? {},
    url: end,
    discard: () => dropResponse(r, deadline),
    stream: () => {
      const from = new PassThrough();
      let n = 0;
      r.on('data', (d: Buffer) => {
        n += d.length;
        if (n > o.maxBytes) {
          const f = new FetchError('too-large', `response over ${o.maxBytes} bytes: ${addressShort(end)}`);
          from.destroy(f);
          abort(f);
        }
      });
      r.on('end', () => clearTimeout(deadline));
      r.on('error', (e: Error) => {
        clearTimeout(deadline);
        from.destroy(e);
      });
      from.on('close', () => {
        if (!r.complete) abort(new FetchError('network', `aborted: ${addressShort(end)}`));
      });
      r.pipe(from);
      return from;
    },
  };
}
