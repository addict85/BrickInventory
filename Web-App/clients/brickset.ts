// An API client, not a router: key, quota and resubmission come in through ./access.

import type { z } from 'zod';
import { BsResponse, BsInstructions, type BsSet, BsSets, checkResponse } from './responses';
import { fetchHttps, excerpt } from '../src/infra/fetch';
import { apiUserAgent } from '../src/infra/appVersion';
import type { ClientsAccess } from './access';
import { errorMessage, reportError } from '../src/infra/error';
import { asFetchError } from './fetchError';
import { withVersion } from '../src/contract/setNumber';
import { attempt } from '../src/infra/result';
import { log } from '../src/infra/log';

const BASE = 'https://brickset.com/api/v3.asmx';

/** EU before NA: the order in which the set number resolution tries them at Rebrickable. */
function itemNumbers(s: z.output<typeof BsSet>): string[] {
  const n = [s.itemNumber?.EU, s.itemNumber?.NA].map(x => String(x ?? '').trim()).filter(x => /^\d{4,8}$/.test(x));
  return [...new Set(n)];
}

async function getApiKey(client: ClientsAccess) {
  return (await client.key('brickset_api_key')) || '';
}

/** POST with form fields: the key in a query string would land in proxy and access logs.
 * Network and timeout errors of the helper carry isTransient; the caller then re-queues. */
async function callOnce(method: string, fields: Record<string, string>): Promise<{ status: number; body: string }> {
  const r = await fetchHttps(`${BASE}/${method}`, {
    hosts: ['brickset.com'],
    maxBytes: 8 * 1024 * 1024,
    timeoutMs: 30_000,
    method: 'POST',
    bodyText: new URLSearchParams(fields).toString(),
    headers: { 'User-Agent': apiUserAgent(), 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  return { status: r.status, body: r.body.toString('utf8') };
}

// A light immediate retry for brief outages before falling back to the (daily)
// retry queue. Only transient errors are repeated.
async function call(method: string, fields: Record<string, string>): Promise<{ status: number; body: string }> {
  const MAX_ATTEMPTS = 2;
  for (let i = 1; ; i++) {
    try {
      return await callOnce(method, fields);
    } catch (e) {
      if ((e as { isTransient?: boolean } | null)?.isTransient && i < MAX_ATTEMPTS) {
        await new Promise(r => setTimeout(r, 1500 * i));
        continue;
      }
      throw e;
    }
  }
}

// Parse Brickset JSON — throws BricksetQuotaError when daily limit is exceeded
class BricksetQuotaError extends Error {
  isQuota: boolean;
  constructor() {
    super('Daily API key usage limit exceeded');
    this.isQuota = true;
  }
}

function parseResponse<T extends z.ZodType>(body: string, schema: T): z.output<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch (_) {
    throw new Error(`Brickset: invalid JSON response: ${excerpt(body)}`);
  }
  // The envelope first: an error response only carries status and message.
  const data = checkResponse('Brickset', BsResponse, raw);
  if (data.status === 'error') {
    if (data.message?.toLowerCase().includes('daily api key usage limit')) throw new BricksetQuotaError();
    const err = Object.assign(new Error(`Brickset API error: ${data.message}`), { detail: data });
    throw err;
  }
  return checkResponse('Brickset', schema, raw);
}

// Check HTTP status — throws BricksetQuotaError on 429 daily limit,
// throws retryable CloudflareRateLimitError on 1015, returns false on other non-200
function checkStatus(status: number, body: string, label: string) {
  if (status === 429) {
    // Distinguish Cloudflare 1015 from Brickset daily quota
    if (body?.includes('1015')) {
      log.info(`  Brickset Cloudflare rate limit (1015) for ${label} — retry in 5 min`);
      const err = Object.assign(new Error(`Cloudflare rate limit (1015) for ${label}`), { isCloudflare: true });
      throw err;
    }
    log.info(`  Brickset 429 (rate limit) for ${label}`);
    throw new BricksetQuotaError();
  }
  // Every other status goes to the log: otherwise a 502 would look as if the queue did nothing.
  if (status !== 200) log.info(`  Brickset HTTP ${status} for ${label}`);
  return status === 200;
}

/** Queue for resubmission; false if the set was already queued too often (then the
 * fallback source applies). `soon` for 5xx of the remote side: they do not depend on the daily quota. */
async function enqueueRetry(client: ClientsAccess, setNumber: string, errorMsg: string | null = null, soon = false) {
  const r = await attempt('brickset:enqueue', client.bricksetReserve(setNumber, errorMsg || 'Quota exceeded', soon));
  if (!r.ok) return false;
  const { attempt: count, queued, atMost } = r.value;
  if (!queued) {
    log.info(`[brickset] ${setNumber}: ${atMost} quota retries exceeded — removed from queue, using fallback`);
    return false;
  }
  log.info(`[brickset] ${setNumber} queued (attempt ${count}/${atMost}): ${errorMsg || 'Quota exceeded'}`);
  return true;
}

async function checkRateLimit(client: ClientsAccess, setNumber: string) {
  try {
    const rl = await client.count('brickset');
    if (!rl.allowed) {
      await enqueueRetry(client, setNumber, `daily limit reached (${rl.count}/${rl.limit} calls)`);
      return false;
    }
    return true;
  } catch (e) {
    // If the quota cannot be read, ask anyway: one call too many is better than a wrong "full".
    reportError('brickset:quota', e);
    return true;
  }
}

/** Remove this set from the Brickset retry list. */
async function fromRetryQueue(client: ClientsAccess, setNumber: string) {
  return client.bricksetForgotten(setNumber);
}

// Remove from queue when a non-quota error occurs — no point retrying
async function removeFromQueue(client: ClientsAccess, setNumber: string) {
  await attempt('brickset:resubmission', fromRetryQueue(client, setNumber));
  log.info(`[brickset] ${setNumber}: non-quota error — removed from retry queue, using fallback`);
}

function detailsOf(s: z.output<typeof BsSet>) {
  return {
    name: s.name || null,
    year: s.year || null,
    theme: s.theme || null,
    pieces: s.pieces || null,
    minifigs: s.minifigs || null,
    image_url: s.image?.imageURL || s.image?.thumbnailURL || null,
    item_numbers: itemNumbers(s),
  };
}

function quotaMessage(f: ReturnType<typeof asFetchError>, otherwise: string): string {
  return f.detail ? `HTTP ${f.detail.meta?.code ?? '429'}: ${excerpt(JSON.stringify(f.detail), 300)}` : otherwise;
}

/** A 5xx stays in the retry queue; any other refusal gives up for the fallback sources. @returns usesFallback */
async function instructionsRefused(client: ClientsAccess, n: string, status: number, body: string): Promise<boolean> {
  log.info(`  Brickset getInstructions HTTP ${status} for ${n}: ${excerpt(body)}`);
  if (status >= 500) {
    await enqueueRetry(client, n, `HTTP ${status}: ${excerpt(body, 300)}`, true);
    return false;
  }
  await removeFromQueue(client, n);
  return true;
}

async function setDetails(client: ClientsAccess, setNumber: string) {
  const key = await getApiKey(client);
  if (!key) return null;
  const n = withVersion(setNumber);
  if (!(await checkRateLimit(client, n))) return null; // limit reached — enqueued for retry
  try {
    const params = JSON.stringify({ setNumber: n, pageSize: 1 });
    const { status, body } = await call('getSets', { apiKey: key, userHash: '', params });
    if (!checkStatus(status, body, n)) return null;
    const s = parseResponse(body, BsSets).sets?.[0];
    if (!s) return null;
    await attempt('brickset:resubmission', fromRetryQueue(client, n));
    return detailsOf(s);
  } catch (e) {
    const f = asFetchError(e);
    if (f.isQuota) {
      await enqueueRetry(client, n, quotaMessage(f, errorMessage(e)));
      return null;
    }
    if (f.isTransient) {
      // Timeout / network error is transient (Brickset currently slow/not
      // reachable) → KEEP it in the retry queue instead of giving up for good.
      await enqueueRetry(client, n, errorMessage(e), true);
      log.info(`  Brickset setAngaben transient error for ${n}: ${errorMessage(e)} — queued for a retry today`);
      return null;
    }
    await removeFromQueue(client, n);
    log.info(`  Brickset setAngaben failed for ${n}: ${errorMessage(e)}`);
    return null;
  }
}

async function getInstructions(client: ClientsAccess, setNumber: string) {
  const key = await getApiKey(client);
  if (!key) return { instructions: [], usesFallback: true };
  const n = withVersion(setNumber);
  if (!(await checkRateLimit(client, n))) return { instructions: [], usesFallback: false }; // limit reached — enqueued, wait for retry
  try {
    const { status, body } = await call('getInstructions2', { apiKey: key, setNumber: n });
    // 429 (quota, Cloudflare 1015) throws in checkStatus; 5xx is the remote side's error, not quota.
    if (status === 429) checkStatus(status, body, n);
    if (status !== 200) return { instructions: [], usesFallback: await instructionsRefused(client, n, status, body) };
    const data = parseResponse(body, BsInstructions);
    const instructions = (data.instructions || []).map(i => ({ url: i.URL, description: i.description }));
    return { instructions, usesFallback: instructions.length === 0 };
  } catch (e) {
    const f = asFetchError(e);
    if (f.isCloudflare) {
      // Cloudflare temporary block — rethrow so the instruction job can retry in 5 min
      throw e;
    }
    if (f.isQuota) {
      const requeued = await enqueueRetry(client, n, quotaMessage(f, `Quota exceeded: ${errorMessage(e)}`));
      return { instructions: [], usesFallback: !requeued };
    }
    if (f.isTransient) {
      // Timeout / network error is transient → keep it in the retry queue and
      // do NOT switch to the fallback sources right away (usesFallback=false)
      // while a retry is pending.
      const requeued = await enqueueRetry(client, n, errorMessage(e));
      log.info(`  Brickset getInstructions transient error for ${n}: ${errorMessage(e)} — queued for a retry`);
      return { instructions: [], usesFallback: !requeued };
    }
    await removeFromQueue(client, n);
    const detail = f.detail ? ` | response: ${excerpt(JSON.stringify(f.detail), 300)}` : '';
    log.info(`  Brickset getInstructions failed for ${n}: ${errorMessage(e)}${detail}`);
    return { instructions: [], usesFallback: true };
  }
}

/**
 * Find a set through a free search query — EAN, barcode or order number.
 */
async function findSetByQuery(client: ClientsAccess, query: string, origin: string) {
  const key = await getApiKey(client);
  if (!key) return null;
  try {
    const params = JSON.stringify({ query, pageSize: 1 });
    const { status, body } = await call('getSets', { apiKey: key, userHash: '', params });
    if (!checkStatus(status, body, `${origin}:${query}`)) return null;
    const s = parseResponse(body, BsSets).sets?.[0];
    if (!s) return null;
    return {
      set_number: `${s.number}-${s.numberVariant}`,
      name: s.name ?? null,
      year: s.year ?? null,
      theme: s.theme ?? null,
      pieces: s.pieces ?? null,
      image_url: s.image?.imageURL || null,
      item_numbers: itemNumbers(s),
    };
  } catch (e) {
    const f = asFetchError(e);
    if (f.isQuota) {
      log.info(`[brickset] Quota exceeded for ${origin} ${query}`);
      return null;
    }
    log.info(`[brickset] ${origin} search for ${query} failed: ${errorMessage(e)}`);
    return null;
  }
}

/** Check the stored key with Brickset (checkKey does not count against the quota). */
async function checkBricksetAccess(client: ClientsAccess): Promise<void> {
  const key = await getApiKey(client);
  if (!key) throw new Error('Brickset API key not configured.');
  const { status, body } = await call('checkKey', { apiKey: key });
  if (status !== 200) throw new Error(`Brickset HTTP ${status}`);
  parseResponse(body, BsResponse);
}

/** One client per access: key, quota and resubmission come from there. */
export function createBrickset(client: ClientsAccess) {
  return {
    checkBricksetAccess: () => checkBricksetAccess(client),
    setDetails: (setNumber: string) => setDetails(client, setNumber),
    getInstructions: (setNumber: string) => getInstructions(client, setNumber),
    getSetByEan: (ean: string) => findSetByQuery(client, ean, 'EAN'),
    getSetByBarcode: (barcode: string) => findSetByQuery(client, barcode, 'barcode'),
    fromRetryQueue: (setNumber: string) => fromRetryQueue(client, setNumber),
  };
}

export type Brickset = ReturnType<typeof createBrickset>;
