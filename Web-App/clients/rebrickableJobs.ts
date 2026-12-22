// Rebrickable for background runs (catalog sync, enrichment): one throttle and one retry for every
// job call, so that no caller builds its own loop. Callers get typed rows, never a URL or a status.
import type { z } from 'zod';
import { fetchHttps } from '../src/infra/fetch';
import { apiUserAgent } from '../src/infra/appVersion';
import { reportError } from '../src/infra/error';
import { log } from '../src/infra/log';
import { attempts } from '../src/infra/result';
import { ALLOWED_REBRICKABLE_HOSTS, hostAllowed, numbersList, pathSegment } from '../src/infra/foreignAddresses';
import type { ClientsAccess } from './access';
import {
  RbColor,
  RbPart,
  RbSetMinifig,
  RbSetPart,
  checkResponse,
  firstBlNumber,
  parseThrottleWait,
  rbPage,
} from './responses';

export const BASE = 'https://rebrickable.com/api/v3';
/** Rebrickable API responses are paged; 32 MB is plenty for each page. */
export const API_MAX_BYTES = 32 * 1024 * 1024;

/** When in doubt let it through: an exceeded daily quota only costs
 * calls — the opposite of the login counter, where the fallback locks. */
export async function dailyQuotaFree(method: ClientsAccess): Promise<boolean> {
  const r = await attempts('pace:check-and-count-quota', method.count('rebrickable'));
  return r.ok ? r.value.allowed : true;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface Jobs {
  method: ClientsAccess;
  key: () => Promise<string | null>;
}

/** A 429 longer than this many times in a row ends the run: Rebrickable is then overloaded, not briefly busy. */
const JOB_MAX_THROTTLED = 5;
const JOB_SERVER_ERROR_WAIT_MS = 10_000;
const JOB_PAGE_LIMIT = 40;

/** `stop`: the run should end (quota used up, Rebrickable down); otherwise only this request is lost. */
type JobAnswer<T> = { ok: true; data: T } | { ok: false; stop: boolean };

/** A 429 waits as told and pauses every process; a server or network error gets one more try after 10 s. */
async function jobGet<T extends z.ZodType>(
  jobs: Jobs,
  key: string,
  url: string,
  schema: T,
): Promise<JobAnswer<z.output<T>>> {
  const tries = { serverErrors: 0, throttled: 0 };
  while (true) {
    if (!(await dailyQuotaFree(jobs.method))) return { ok: false, stop: true };
    await jobs.method.throttle.background.waitForSlot();
    const r = await jobFetch(key, url);
    const again = await waitedToRetry(jobs, r, tries);
    if (again === 'give_up') return { ok: false, stop: true };
    if (again || !r) continue;
    return r.status === 200 ? parsedAnswer(schema, r.body) : { ok: false, stop: false };
  }
}

/** true after waiting for another try, 'give_up' when the run should end, false for a final answer. */
async function waitedToRetry(
  jobs: Jobs,
  r: Awaited<ReturnType<typeof jobFetch>>,
  tries: { serverErrors: number; throttled: number },
): Promise<boolean | 'give_up'> {
  if (r?.status === 429) {
    if (tries.throttled++ >= JOB_MAX_THROTTLED) return 'give_up';
    await throttle(jobs, r.body);
    return true;
  }
  if (r && r.status < 500) return false;
  if (tries.serverErrors++ > 0) return 'give_up';
  await sleep(JOB_SERVER_ERROR_WAIT_MS);
  return true;
}

async function throttle(jobs: Jobs, body: Buffer): Promise<void> {
  const wait = parseThrottleWait(body.toString('utf8'));
  jobs.method.throttle.background.throttle(wait);
  await sleep(wait);
}

function jobFetch(key: string, url: string) {
  return fetchHttps(url, {
    hosts: ALLOWED_REBRICKABLE_HOSTS,
    maxBytes: API_MAX_BYTES,
    timeoutMs: 30_000,
    headers: { Authorization: `key ${key}`, 'User-Agent': apiUserAgent() },
  }).catch((e: unknown) => {
    reportError('rebrickable:fetch', e);
    return null;
  });
}

function parsedAnswer<T extends z.ZodType>(schema: T, body: Buffer): JobAnswer<z.output<T>> {
  try {
    return { ok: true, data: checkResponse('Rebrickable', schema, JSON.parse(body.toString('utf8'))) };
  } catch (e) {
    reportError('rebrickable:job-response', e);
    return { ok: false, stop: false };
  }
}

/** Every row of a paged list; a page that fails ends the list, a foreign `next` too (it would get the key). */
async function* jobRows<T extends z.ZodType>(jobs: Jobs, apiPath: string, row: T): AsyncGenerator<z.output<T>> {
  const key = await jobs.key();
  if (!key) return;
  const page = rbPage(row);
  type Page = z.output<typeof page>;
  let url: string | null = `${BASE}${apiPath}`;
  for (let n = 0; url && n < JOB_PAGE_LIMIT; n++) {
    const answer: JobAnswer<Page> = await jobGet(jobs, key, url, page);
    if (!answer.ok) return;
    yield* answer.data.results;
    const next: string | null | undefined = answer.data.next;
    url = next && hostAllowed(next, ALLOWED_REBRICKABLE_HOSTS) ? next : null;
    if (next && !url) log.error(`[rebrickable] next points to a foreign host, ${apiPath} stays incomplete`);
  }
}

/** A set's parts with part details, for background runs. */
function setParts(jobs: Jobs, setNumber: string): AsyncGenerator<z.output<typeof RbSetPart>> {
  return jobRows(jobs, `/lego/sets/${pathSegment(setNumber)}/parts/?page_size=500&inc_part_details=1`, RbSetPart);
}

/** A set's minifigs, for background runs; empty without key or answer. */
async function setMinifigs(jobs: Jobs, setNumber: string) {
  const out: { figNumber: string; figName: string | null; quantity: number; imageUrl: string | null }[] = [];
  for await (const m of jobRows(jobs, `/lego/sets/${pathSegment(setNumber)}/minifigs/?page_size=100`, RbSetMinifig))
    out.push({
      figNumber: m.set_num,
      figName: m.set_name || null,
      quantity: m.quantity || 1,
      imageUrl: m.set_img_url || null,
    });
  return out;
}

/** Up to 500 numbers per request (one page). Yields only batches that were answered; `asked`
 * lets the caller note the numbers Rebrickable does not know. */
async function* partsByNumbers(
  jobs: Jobs,
  partNumbers: readonly string[],
): AsyncGenerator<{ asked: string[]; parts: { partNumber: string; blNumber: string | null }[] }> {
  const key = await jobs.key();
  if (!key) return;
  const BATCH = 500;
  for (let i = 0; i < partNumbers.length; i += BATCH) {
    const asked = partNumbers.slice(i, i + BATCH);
    const url = `${BASE}/lego/parts/?part_nums=${numbersList(asked)}&page_size=${BATCH}`;
    const answer = await jobGet(jobs, key, url, rbPage(RbPart));
    if (!answer.ok) {
      if (answer.stop) return;
      continue;
    }
    const parts = answer.data.results.map(p => ({ partNumber: p.part_num, blNumber: firstBlNumber(p.external_ids) }));
    yield { asked, parts };
  }
}

/** Every Rebrickable color with its BrickLink number (null if it has none), for the catalog sync. */
async function* colors(
  jobs: Jobs,
): AsyncGenerator<{ id: number; name: string; hex: string | null; blColorId: number | null }> {
  for await (const c of jobRows(jobs, '/lego/colors/?page_size=200', RbColor))
    yield { id: c.id, name: c.name ?? '', hex: c.rgb || null, blColorId: blColorNumber(c.external_ids) };
}

/** Rebrickable delivers the BrickLink color numbers as `{ext_ids: [...]}` or as the bare list. */
function blColorNumber(ext: Record<string, unknown> | null | undefined): number | null {
  const bl = ext?.BrickLink as { ext_ids?: unknown[] } | unknown[] | undefined;
  const first = Array.isArray(bl) ? bl[0] : bl?.ext_ids?.[0];
  const n = Number(first);
  return first != null && Number.isInteger(n) ? n : null;
}

/** Bound to one access, like the rest of the client (createRebrickable). */
export function createRebrickableJobs(method: ClientsAccess, key: () => Promise<string | null>) {
  const jobs: Jobs = { method, key };
  return {
    setParts: (setNumber: string) => setParts(jobs, setNumber),
    setMinifigs: (setNumber: string) => setMinifigs(jobs, setNumber),
    partsByNumbers: (partNumbers: readonly string[]) => partsByNumbers(jobs, partNumbers),
    colors: () => colors(jobs),
  };
}
