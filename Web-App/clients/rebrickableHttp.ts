// Requests to Rebrickable under its key, daily quota and throttle, and file downloads from its CDN.

import { pipeline } from 'node:stream/promises';
import { fetchHttps, openHttps, FetchError, type FetchResponse, type FetchStream } from '../src/infra/fetch';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { errorMessage, reportAndDeliver, withoutMissingFile } from '../src/infra/error';
import { apiUserAgent } from '../src/infra/appVersion';
import type { ClientsAccess } from './access';
import { CDN_USER_AGENT } from './imageCdn';
import { RebrickableLocked, RebrickableThrottled } from './rebrickableErrors';
import { API_MAX_BYTES, BASE, dailyQuotaFree } from './rebrickableJobs';
import type { z } from 'zod';
import { checkResponse, parseThrottleWait } from './responses';
import { ALLOWED_DOWNLOAD_HOSTS, ALLOWED_API_HOSTS, ALLOWED_REBRICKABLE_HOSTS } from '../src/infra/externalAddresses';
import { log } from '../src/infra/log';

/** The Rebrickable key from the central settings. */
export async function getRbKey(rb: RebrickableClient): Promise<string | null> {
  return (await rb.method.key('rebrickable_api_key')) || null;
}

/** A GET with daily quota and throttle. Every failure (no key, quota, network, status) is
 * null: the callers then search on the next path. */
export async function rebrickableJson<T extends z.ZodType>(
  rb: RebrickableClient,
  path: string,
  schema: T,
): Promise<z.output<T> | null> {
  const key = await getRbKey(rb);
  if (!key) return null;
  if (!(await dailyQuotaFree(rb.method))) {
    log.info(`[rebrickable] daily limit reached — ${path} skipped`);
    return null;
  }
  await rb.method.throttle.foreground.waitForSlot();
  // Exception: one source among several; without an answer the own catalog applies.
  try {
    const r = await httpsGetRobust(rb, `${BASE}${path}`, { Authorization: `key ${key}` }, 8000);
    return r.status === 200 ? checkResponse('Rebrickable', schema, JSON.parse(r.body)) : null;
  } catch (e) {
    return reportAndDeliver(`rebrickable:${path}`, null)(e);
  }
}

/** Three attempts on 429 and network errors; at Rebrickable 403 means "unknown". */
export async function httpsGetRobust(
  rb: RebrickableClient,
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 60000,
): Promise<{ status: number; body: string; buffer: Buffer }> {
  const hosts = Object.keys(headers).some(k => k.toLowerCase() === 'authorization')
    ? ALLOWED_REBRICKABLE_HOSTS
    : ALLOWED_API_HOSTS;
  for (let attempt = 1; ; attempt++) {
    const r = await fetchOnce(url, { hosts, timeoutMs, headers }, attempt < 3);
    if (!r) continue;
    if (r.status === 429) {
      if (await throttledWait(rb, url, r, attempt < 3)) continue;
      return { status: 429, body: '', buffer: Buffer.alloc(0) };
    }
    if (r.status === 403) return { status: 403, body: '', buffer: Buffer.alloc(0) };
    return { status: r.status, body: r.body.toString('utf-8'), buffer: r.body };
  }
}

/** null after a transient error that is worth another attempt. */
async function fetchOnce(
  url: string,
  o: { hosts: typeof ALLOWED_API_HOSTS; timeoutMs: number; headers: Record<string, string> },
  again: boolean,
): Promise<FetchResponse | null> {
  try {
    return await fetchHttps(url, {
      hosts: o.hosts,
      maxBytes: API_MAX_BYTES,
      timeoutMs: o.timeoutMs,
      headers: { 'User-Agent': apiUserAgent(), ...o.headers },
    });
  } catch (e) {
    if (!(e instanceof FetchError && e.isTransient && again)) throw e;
    await sleep(1500);
    return null;
  }
}

/** @returns whether it waited for another attempt. */
async function throttledWait(rb: RebrickableClient, url: string, r: FetchResponse, again: boolean): Promise<boolean> {
  const wait = parseThrottleWait(r.body.toString('utf-8'));
  log.info(`[rebrickable] 429 throttled, waiting ${wait}ms...`);
  // Pauses Rebrickable for every process; another host's 429 (instruction images) says nothing.
  if (new URL(url).hostname === 'rebrickable.com') rb.method.throttle.foreground.throttle(wait);
  if (!again) return false;
  await sleep(wait);
  return true;
}

export async function rbGet<T extends z.ZodType>(
  rb: RebrickableClient,
  apiPath: string,
  schema: T,
  params: Record<string, string | number> = {},
): Promise<z.output<T> | null> {
  const key = await getRbKey(rb);
  if (!key) throw new RebrickableLocked('no_key', 'Rebrickable API key not configured.');
  await rb.method.throttle.foreground.waitForSlot();
  if (!(await dailyQuotaFree(rb.method))) {
    // The number from the shared counter, so the text follows the limit.
    const { limit } = await rb.method.quotaStatus('rebrickable');
    throw new RebrickableLocked('quota', `Rebrickable daily limit reached (${limit}/day). Try again tomorrow.`);
  }
  const qs = new URLSearchParams({ page_size: '500', ...params }).toString();
  const { status, body } = await httpsGetRobust(rb, `${BASE}${apiPath}?${qs}`, { Authorization: `key ${key}` }, 45000);
  if (status === 404) return null;
  if (status === 429) throw new RebrickableThrottled(`Rebrickable 429 for ${apiPath}`);
  if (status !== 200) throw new Error(`Rebrickable ${status}: ${body.substring(0, 150)}`);
  return checkResponse('Rebrickable', schema, JSON.parse(body));
}

/** Upper limit per file (an instruction rarely exceeds 150 MB): a server that sends endlessly
 * would otherwise fill the disk. Aborted within the stream. */
const DOWNLOAD_MAX_BYTES = 300 * 1024 * 1024;

/** An existing file only counts when the service can read it and it is not a stub: one of
 * another owner (mode 0600) or a half-written one would otherwise never be fetched again. */
async function usableFile(file: string): Promise<boolean> {
  const f = await fs.promises.open(file, 'r').catch(withoutMissingFile('download:existing', null));
  if (!f) return false;
  try {
    return (await f.stat()).size >= 100;
  } finally {
    await f.close();
  }
}

/** `start`: what the file must start with (instructions: `%PDF-`), otherwise it does not land in the shared cache.
 * Written under a temporary name and renamed: readers never see a half-written file. */
export async function downloadFile(
  url: string,
  destPath: string,
  maxBytes = DOWNLOAD_MAX_BYTES,
  start?: Buffer,
  userAgent = CDN_USER_AGENT,
) {
  if (await usableFile(destPath)) return true;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  // What lands here, the server delivers to every account: hence the
  // host list on every hop, not only on the first address.
  let reply: FetchStream;
  try {
    reply = await openHttps(url, {
      hosts: ALLOWED_DOWNLOAD_HOSTS,
      maxBytes,
      timeoutMs: 10 * 60_000,
      headers: {
        'User-Agent': userAgent,
        Referer: 'https://rebrickable.com/',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });
  } catch (e) {
    log.warn(`[download] ${errorMessage(e)}`);
    return false;
  }
  if (reply.status !== 200) {
    reply.discard();
    return false;
  }
  const part = `${destPath}.${process.pid}.${randomUUID()}.part`;
  try {
    await pipeline(reply.stream(), fs.createWriteStream(part));
    if ((await fs.promises.stat(part)).size < 100) return false;
    if (start && !(await beginsWith(part, start))) {
      log.warn(`[download] the start of the file does not match, dropped: ${url}`);
      return false;
    }
    await fs.promises.rename(part, destPath);
    return true;
  } catch (e) {
    log.warn(`[download] aborted: ${errorMessage(e)}`);
    return false;
  } finally {
    await fs.promises.rm(part, { force: true });
  }
}

async function beginsWith(file: string, start: Buffer): Promise<boolean> {
  const f = await fs.promises.open(file, 'r');
  try {
    const header = Buffer.alloc(start.length);
    const { bytesRead } = await f.read(header, 0, start.length, 0);
    return bytesRead === start.length && header.equals(start);
  } finally {
    await f.close();
  }
}

export function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms));
}

/** Access and intermediate state of a client; every function gets it as first parameter. */
export interface RebrickableClient {
  method: ClientsAccess;
  themes: Map<number | string, string | null>;
  colors: { id: number; name: string; hex: string | null }[] | null;
  /** The answer concerns the service, not the number; only a new client asks again. */
  filterIneffective: boolean;
}
