// An API client, not a router: that is why it does not live under routes/.
import { NO_COLOR } from '../src/infra/validate';

import { pipeline } from 'node:stream/promises';
import { fetchHttps, openHttps, FetchError, type FetchResponse, type FetchStream } from '../src/infra/fetch';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { errorMessage, reportAndDeliver, reportError, withoutMissingFile } from '../src/infra/error';
import { withVersion } from '../src/contract/setNumber';
import type { ClientsAccess } from './access';
import { attempts } from '../src/infra/result';
import type { z } from 'zod';
import {
  RbSet,
  RbTheme,
  RbPart,
  RbSetPart as RbSetPartSchema,
  RbSetMinifig,
  RbMinifig,
  RbColor,
  RbPartColor,
  rbPage,
  checkResponse,
} from './responses';
import {
  ALLOWED_DOWNLOAD_HOSTS,
  ALLOWED_API_HOSTS,
  ALLOWED_REBRICKABLE_HOSTS,
  hostAllowed,
  pathSegment,
} from '../src/infra/foreignAddresses';
import { log } from '../src/infra/log';

const BASE = 'https://rebrickable.com/api/v3';

/** A part row as /lego/sets/{id}/parts returns it. */
export type RbSetPart = z.output<typeof RbSetPartSchema>;
const SetPartPage = rbPage(RbSetPartSchema);

/** The Rebrickable key from the central settings. */
async function getRbKey(client: Rb): Promise<string | null> {
  return (await client.method.key('rebrickable_api_key')) || null;
}

/** When in doubt let it through: an exceeded daily quota only costs
 * calls — the opposite of the login counter, where the fallback locks. */
async function dailyQuotaFree(client: Rb): Promise<boolean> {
  const r = await attempts('pace:check-and-count-quota', client.method.count('rebrickable'));
  return r.ok ? r.value.allowed : true;
}

/** Response: {"detail": "… Expected available in 2 seconds."} */
export function parseThrottleWait(body: string) {
  try {
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    const match = data?.detail?.match(/(\d+)\s*second/);
    if (match) return parseInt(match[1], 10) * 1000 + 500;
  } catch (e) {
    reportError('quota:read-retry-after', e);
  }
  return 5000;
}

/** A GET with daily quota and throttle. Every failure (no key, quota, network, status) is
 * null: the callers then search on the next path. */
async function rebrickableJson<T extends z.ZodType>(client: Rb, path: string, schema: T): Promise<z.output<T> | null> {
  const key = await getRbKey(client);
  if (!key) return null;
  if (!(await dailyQuotaFree(client))) {
    log.info(`[rebrickable] daily limit reached — ${path} skipped`);
    return null;
  }
  await client.method.throttle.foreground.waitForSlot();
  // Exception: one source among several; without an answer the own catalog applies.
  try {
    const r = await httpsGetRobust(client, `${BASE}${path}`, { Authorization: `key ${key}` }, 8000);
    return r.status === 200 ? checkResponse('Rebrickable', schema, JSON.parse(r.body)) : null;
  } catch (e) {
    return reportAndDeliver(`rebrickable:${path}`, null)(e);
  }
}

/** Rebrickable API responses are paged; 32 MB is plenty for each page. */
const API_MAX_BYTES = 32 * 1024 * 1024;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/** Three attempts on 429 and network errors; at Rebrickable 403 means "unknown". */
async function httpsGetRobust(
  client: Rb,
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 60000,
): Promise<{ status: number; body: string; buffer: Buffer }> {
  const hosts = Object.keys(headers).some(k => k.toLowerCase() === 'authorization')
    ? ALLOWED_REBRICKABLE_HOSTS
    : ALLOWED_API_HOSTS;
  for (let attempt = 1; ; attempt++) {
    let r: FetchResponse;
    try {
      r = await fetchHttps(url, {
        hosts,
        maxBytes: API_MAX_BYTES,
        timeoutMs: timeoutMs,
        headers: { 'User-Agent': BROWSER_UA, ...headers },
      });
    } catch (e) {
      if (e instanceof FetchError && e.isTransient && attempt < 3) {
        await sleep(1500);
        continue;
      }
      throw e;
    }
    if (r.status === 429) {
      const wait = parseThrottleWait(r.body.toString('utf-8'));
      log.info(`[rebrickable] 429 throttled, waiting ${wait}ms...`);
      // Pauses Rebrickable for every process; another host's 429 (instruction images) says nothing.
      if (new URL(url).hostname === 'rebrickable.com') client.method.throttle.foreground.throttle(wait);
      if (attempt < 3) {
        await sleep(wait);
        continue;
      }
      return { status: 429, body: '', buffer: Buffer.alloc(0) };
    }
    if (r.status === 403) return { status: 403, body: '', buffer: Buffer.alloc(0) };
    return { status: r.status, body: r.body.toString('utf-8'), buffer: r.body };
  }
}

/** A request without its own retry: the caller (background runs) handles throttle
 * and daily quota. A network error is status 0, not a throw. */
export async function rebrickableRaw(url: string, rbKey: string): Promise<{ status: number; body: string }> {
  return fetchHttps(url, {
    hosts: ALLOWED_REBRICKABLE_HOSTS,
    maxBytes: API_MAX_BYTES,
    timeoutMs: 30_000,
    headers: { Authorization: `key ${rbKey}`, 'User-Agent': 'BrickInventory/1.0' },
  }).then(
    r => ({ status: r.status, body: r.body.toString('utf8') }),
    (e: unknown) => {
      reportError('rebrickable:fetch', e);
      return { status: 0, body: '' };
    },
  );
}

/** No further request can succeed; loops over many numbers abort. */
export class RebrickableLocked extends Error {
  constructor(
    readonly reason: 'quota' | 'no_key',
    text: string,
  ) {
    super(text);
  }
}

async function rbGet<T extends z.ZodType>(
  client: Rb,
  apiPath: string,
  schema: T,
  params: Record<string, string | number> = {},
): Promise<z.output<T> | null> {
  const key = await getRbKey(client);
  if (!key) throw new RebrickableLocked('no_key', 'Rebrickable API key not configured.');
  await client.method.throttle.foreground.waitForSlot();
  if (!(await dailyQuotaFree(client))) {
    // The number from the shared counter, so the text follows the limit.
    const { limit } = await client.method.quotaStatus('rebrickable');
    throw new RebrickableLocked('quota', `Rebrickable Tageslimit erreicht (${limit}/Tag). Versuche es morgen wieder.`);
  }
  const qs = new URLSearchParams({ page_size: '500', ...params }).toString();
  const { status, body } = await httpsGetRobust(client, `${BASE}${apiPath}?${qs}`, { Authorization: `key ${key}` }, 45000);
  if (status === 404) return null;
  if (status !== 200) throw new Error(`Rebrickable ${status}: ${body.substring(0, 150)}`);
  return checkResponse('Rebrickable', schema, JSON.parse(body));
}

async function getThemeName(client: Rb, themeId: number | string) {
  if (!themeId) return null;
  if (client.themes.has(themeId)) return client.themes.get(themeId);
  const d = await rbGet(client, `/lego/themes/${pathSegment(themeId)}/`, RbTheme);
  const name = d?.name || null;
  client.themes.set(themeId, name);
  return name;
}

/** The master data of a set; null if Rebrickable does not know it. */
async function fetchSet(client: Rb, number: string) {
  return rbGet(client, `/lego/sets/${pathSegment(number)}/`, RbSet);
}

/** The part list page by page. `refused`: Rebrickable answered 403 (set unknown or no
 * access) — the caller should notice that. */
async function fetchSetParts(client: Rb, n: string): Promise<{ parts: RbSetPart[]; refused: boolean }> {
  const key = await getRbKey(client);
  if (!key) throw new Error('Rebrickable API key not configured.');
  const allParts: RbSetPart[] = [];
  let url: string | null = `${BASE}/lego/sets/${pathSegment(n)}/parts/?page_size=500&inc_part_details=1`;
  let pages = 0;
  while (url && pages++ < 40) {
    if (!(await dailyQuotaFree(client))) {
      log.error(
        `[rebrickable] daily limit (${(await client.method.quotaStatus('rebrickable')).limit}/day) reached — ${n} skipped`,
      );
      break;
    }
    await client.method.throttle.foreground.waitForSlot();
    let status: number, body: string;
    try {
      ({ status, body } = await httpsGetRobust(client, url, { Authorization: `key ${key}` }, 60000));
    } catch (e) {
      log.error(`  Parts page ${pages} failed: ${errorMessage(e)}`);
      break;
    }
    if (status === 403) {
      log.info(`  Parts HTTP 403 for ${n} — set not found or access denied, skipping`);
      return { parts: allParts, refused: true };
    }
    if (status === 404) break;
    if (status !== 200) {
      log.error(`  Parts HTTP ${status}`);
      break;
    }
    let data: z.output<typeof SetPartPage>;
    try {
      data = checkResponse('Rebrickable', SetPartPage, JSON.parse(body));
    } catch (e) {
      reportError('rebrickable:parts-page', e);
      break;
    }
    allParts.push(...(data.results || []));
    // Otherwise a foreign `next` would receive the key.
    url = data.next && hostAllowed(String(data.next), ALLOWED_REBRICKABLE_HOSTS) ? data.next : null;
    if (data.next && !url) log.error(`  Parts page ${pages}: next points to a foreign host, ${n} stays incomplete`);
    if (url) await sleep(500);
  }
  return { parts: allParts, refused: false };
}

async function scrapeInstructions(client: Rb, setNumber: string) {
  const n = withVersion(setNumber);
  const { status, body } = await httpsGetRobust(
    client,
    `https://rebrickable.com/sets/${pathSegment(n)}/`,
    { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' },
    8000,
  );
  if (status !== 200) return [];
  const found: { url: string; description: string }[] = [];
  for (const re of [
    /href="(https?:\/\/[^"]*lego\.com[^"]*\.pdf[^"]*)"/gi,
    /href="(https?:\/\/cdn\.rebrickable\.com\/media\/instructions[^"]+\.pdf[^"]*)"/gi,
    /href="(https?:\/\/assets\.lego\.com[^"]*\.pdf[^"]*)"/gi,
  ]) {
    for (const m of body.matchAll(re)) {
      // As a constant, because the callback does not know `m` as non-null.
      const hits = m[1];
      if (hits && !found.find(f => f.url === hits)) found.push({ url: hits, description: `Anleitung ${n}` });
    }
  }
  return found;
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
async function downloadFile(url: string, destPath: string, maxBytes = DOWNLOAD_MAX_BYTES, start?: Buffer) {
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
        'User-Agent': BROWSER_UA,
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

function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms));
}

async function getSetMinifigs(client: Rb, setNumber: string) {
  const n = withVersion(setNumber);
  try {
    const key = await getRbKey(client);
    if (!key) return [];
    await client.method.throttle.background.waitForSlot();
    const { status, body } = await httpsGetRobust(
      client,
      `${BASE}/lego/sets/${pathSegment(n)}/minifigs/?page_size=100`,
      { Authorization: `key ${key}` },
      30000,
    );
    if (status !== 200) return [];
    const data = checkResponse('Rebrickable', rbPage(RbSetMinifig), JSON.parse(body));
    return data.results.map(m => ({
      fig_number: m.set_num,
      fig_name: m.set_name ?? '',
      quantity: m.quantity || 1,
      image_url: m.set_img_url || null,
    }));
  } catch (e) {
    log.info(`  Minifigs fetch failed for ${n}: ${errorMessage(e)}`);
    return [];
  }
}

async function getMinifigInfo(client: Rb, figNumber: string) {
  const data = await rbGet(client, `/lego/minifigs/${pathSegment(figNumber)}/`, RbMinifig);
  if (!data) return null;
  return {
    fig_number: data.set_num || figNumber,
    fig_name: data.name || null,
    image_url: data.set_img_url || null,
  };
}

async function getBrickColors(client: Rb) {
  if (client.colors) return client.colors;
  const key = await getRbKey(client);
  if (!key) return [];
  const { status, body } = await httpsGetRobust(
    client,
    `${BASE}/lego/colors/?page_size=500`,
    { Authorization: `key ${key}` },
    15000,
  );
  if (status !== 200) return [];
  const data = checkResponse('Rebrickable', rbPage(RbColor), JSON.parse(body));
  client.colors = data.results.map(c => ({ id: c.id, name: c.name ?? '', hex: c.rgb || null }));
  return client.colors;
}

/** The parts of a minifig; null without key or answer (do not remember), an error is thrown. */
async function fetchMinifigParts(
  client: Rb,
  figNumber: string,
): Promise<{ part_num: string; color_id: number; quantity: number; bl_part_num: string | null }[] | null> {
  const key = await getRbKey(client);
  if (!key) return null;
  if (!(await dailyQuotaFree(client))) {
    log.error(
      `[rebrickable] daily limit (${(await client.method.quotaStatus('rebrickable')).limit}/day) reached — minifig parts for ${figNumber} skipped`,
    );
    return null;
  }
  await client.method.throttle.foreground.waitForSlot();
  const { status, body } = await httpsGetRobust(
    client,
    `${BASE}/lego/minifigs/${pathSegment(figNumber)}/parts/?page_size=200&inc_part_details=1`,
    { Authorization: `key ${key}` },
    30000,
  );
  if (status !== 200) return null;
  const data = checkResponse('Rebrickable', SetPartPage, JSON.parse(body));
  return data.results
    .filter(r => r.part.part_num)
    .map(r => ({
      part_num: r.part.part_num,
      color_id: r.color.id ?? 0,
      quantity: r.quantity || 1,
      bl_part_num: firstBlNumber(r.part.external_ids),
    }));
}

/** A part with its image in the chosen color; null if Rebrickable returns nothing. */
async function lookupPart(client: Rb, partNumber: string, colorId?: number | null) {
  const key = await getRbKey(client);
  if (!key) return null;
  await client.method.throttle.background.waitForSlot();
  const { status, body } = await httpsGetRobust(
    client,
    `https://rebrickable.com/api/v3/lego/parts/?part_nums=${encodeURIComponent(partNumber)}&page_size=1`,
    { Authorization: `key ${key}` },
    15000,
  );
  if (status !== 200) return null;
  const d = checkResponse('Rebrickable', rbPage(RbPart), JSON.parse(body));
  const part = d.results[0];
  if (!part) return null;
  let image_url = part.part_img_url || null;

  // The image in the chosen color only comes through the parts/colors endpoint.
  if (colorId !== null && colorId !== undefined && colorId !== NO_COLOR) {
    try {
      await client.method.throttle.background.waitForSlot();
      const colorResp = await httpsGetRobust(
        client,
        `https://rebrickable.com/api/v3/lego/parts/${encodeURIComponent(partNumber)}/colors/${colorId}/`,
        { Authorization: `key ${key}` },
        15000,
      );
      if (colorResp.status === 200) {
        const cd = checkResponse('Rebrickable', RbPartColor, JSON.parse(colorResp.body));
        if (cd.part_img_url) image_url = cd.part_img_url;
      }
    } catch (e) {
      reportError('rebrickable:color-image', e);
    }
  }

  return {
    part_name: part.name || null,
    category_name: part.part_cat_id ? String(part.part_cat_id) : null,
    image_url,
  };
}

// BrickLink → Rebrickable for wanted lists; otherwise the tree goes the other way (external_ids).

/** The first BrickLink number of a part; Rebrickable returns them as a list. */
function firstBlNumber(ext: Record<string, unknown> | null | undefined): string | null {
  const bl = ext?.BrickLink;
  return Array.isArray(bl) && bl[0] != null ? String(bl[0]) : null;
}

function carriesBlNumber(row: unknown, blId: string): boolean {
  const ext = (row as { external_ids?: Record<string, unknown> } | null)?.external_ids;
  const raw = ext?.BrickLink;
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { ext_ids?: unknown[] } | undefined)?.ext_ids)
      ? (raw as { ext_ids: unknown[] }).ext_ids
      : [];
  return list.some(x => String(x).toLowerCase() === blId.toLowerCase());
}

/** A BrickLink part number as Rebrickable number; null unless the mapping is proven. */
async function blPartToRb(client: Rb, blId: string): Promise<string | null> {
  // Path 1: most parts carry the same number in both services; external_ids turns that guess
  // into a mapping.
  const direct = await rbGet(client, `/lego/parts/${pathSegment(blId)}/`, RbPart);
  if (direct && carriesBlNumber(direct, blId)) return String(direct.part_num);

  // Path 2: the filter, with a cross-check.
  if (client.filterIneffective) return null;
  const filtered = await rbGet(client, '/lego/parts/', rbPage(RbPart), { bricklink_id: blId, page_size: 20 });
  if (!filtered) return null;
  // More than a thousand hits for ONE number cannot be what the filter
  // meant — then it was ignored.
  if (Number(filtered.count) > 1000) {
    client.filterIneffective = true;
    return null;
  }
  for (const t of filtered.results ?? []) {
    if (carriesBlNumber(t, blId)) return String(t.part_num);
  }
  return null;
}

/** Whether the filter has meanwhile been recognized as ineffective — for the report. */
function blFilterIneffective(client: Rb): boolean {
  return client.filterIneffective;
}

/** A small request with the stored key — for the test button of the setup. */
async function checkRebrickableAccess(client: Rb): Promise<void> {
  await rbGet(client, '/lego/themes/', rbPage(RbTheme), { page_size: 1 });
}

/** Access and intermediate state of a client; every function gets it as first parameter. */
interface Rb {
  method: ClientsAccess;
  themes: Map<number | string, string | null>;
  colors: { id: number; name: string; hex: string | null }[] | null;
  /** The answer concerns the service, not the number; only a new client asks again. */
  filterIneffective: boolean;
}

/** One client per access: what it remembers applies only to it, not to the process. */
export function createRebrickable(method: ClientsAccess) {
  const r: Rb = { method, themes: new Map(), colors: null, filterIneffective: false };
  const bound =
    <A extends unknown[], E>(f: (r: Rb, ...a: A) => E) =>
    (...a: A) =>
      f(r, ...a);
  return {
    rebrickableJson: <T extends z.ZodType>(path: string, schema: T) => rebrickableJson(r, path, schema),
    checkRebrickableAccess: bound(checkRebrickableAccess),
    lookupPart: bound(lookupPart),
    fetchSet: bound(fetchSet),
    fetchSetParts: bound(fetchSetParts),
    fetchMinifigParts: bound(fetchMinifigParts),
    getThemeName: bound(getThemeName),
    scrapeInstructions: bound(scrapeInstructions),
    getSetMinifigs: bound(getSetMinifigs),
    getMinifigInfo: bound(getMinifigInfo),
    getBrickColors: bound(getBrickColors),
    getRbKey: bound(getRbKey),
    httpsGetRobust: bound(httpsGetRobust),
    blPartToRb: bound(blPartToRb),
    blFilterIneffective: bound(blFilterIneffective),
  };
}

export type Rebrickable = ReturnType<typeof createRebrickable>;

export { downloadFile, sleep, firstBlNumber };
