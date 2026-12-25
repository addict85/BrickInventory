// An API client, not a router: that is why it does not live under routes/.
import { NO_COLOR } from '../src/contract/input';

import { errorMessage, reportError } from '../src/infra/error';
import { withVersion } from '../src/contract/setNumber';
import type { ClientsAccess } from './access';
import { BASE, createRebrickableJobs, dailyQuotaFree } from './rebrickableJobs';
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
  firstBlNumber,
  parseThrottleWait,
} from './responses';
import { ALLOWED_REBRICKABLE_HOSTS, hostAllowed, pathSegment } from '../src/infra/foreignAddresses';
import { log } from '../src/infra/log';
import { downloadFile, getRbKey, httpsGetRobust, rbGet, rebrickableJson, sleep } from './rebrickableHttp';
import type { RebrickableClient } from './rebrickableHttp';

/** A part row as /lego/sets/{id}/parts returns it. */
export type RbSetPart = z.output<typeof RbSetPartSchema>;
const SetPartPage = rbPage(RbSetPartSchema);

async function getThemeName(rb: RebrickableClient, themeId: number | string) {
  if (!themeId) return null;
  if (rb.themes.has(themeId)) return rb.themes.get(themeId);
  const d = await rbGet(rb, `/lego/themes/${pathSegment(themeId)}/`, RbTheme);
  const name = d?.name || null;
  rb.themes.set(themeId, name);
  return name;
}

/** The master data of a set; null if Rebrickable does not know it. */
async function fetchSet(rb: RebrickableClient, number: string) {
  return rbGet(rb, `/lego/sets/${pathSegment(number)}/`, RbSet);
}

/** One page of a part list. `stop` ends the list where it stands (limit, network, 404, other
 * status, unreadable body); each cause is logged where it happens. */
type PartsPage = { kind: 'page'; parts: RbSetPart[]; next: string | null } | { kind: 'refused' } | { kind: 'stop' };

async function fetchPartsPage(
  rb: RebrickableClient,
  key: string,
  url: string,
  page: number,
  n: string,
): Promise<PartsPage> {
  if (!(await dailyQuotaFree(rb.method))) {
    log.error(
      `[rebrickable] daily limit (${(await rb.method.quotaStatus('rebrickable')).limit}/day) reached — ${n} skipped`,
    );
    return { kind: 'stop' };
  }
  await rb.method.throttle.foreground.waitForSlot();
  let status: number, body: string;
  try {
    ({ status, body } = await httpsGetRobust(rb, url, { Authorization: `key ${key}` }, 60000));
  } catch (e) {
    log.error(`  Parts page ${page} failed: ${errorMessage(e)}`);
    return { kind: 'stop' };
  }
  if (status === 403) {
    log.info(`  Parts HTTP 403 for ${n} — set not found or access denied, skipping`);
    return { kind: 'refused' };
  }
  if (status === 404) return { kind: 'stop' };
  if (status !== 200) {
    log.error(`  Parts HTTP ${status}`);
    return { kind: 'stop' };
  }
  try {
    const data = checkResponse('Rebrickable', SetPartPage, JSON.parse(body));
    return { kind: 'page', parts: data.results || [], next: data.next ?? null };
  } catch (e) {
    reportError('rebrickable:parts-page', e);
    return { kind: 'stop' };
  }
}

/** The part list page by page. `refused`: Rebrickable answered 403 (set unknown or no
 * access) — the caller should notice that. */
async function fetchSetParts(rb: RebrickableClient, n: string): Promise<{ parts: RbSetPart[]; refused: boolean }> {
  const key = await getRbKey(rb);
  if (!key) throw new Error('Rebrickable API key not configured.');
  const allParts: RbSetPart[] = [];
  let url: string | null = `${BASE}/lego/sets/${pathSegment(n)}/parts/?page_size=500&inc_part_details=1`;
  let pages = 0;
  while (url && pages++ < 40) {
    const page = await fetchPartsPage(rb, key, url, pages, n);
    if (page.kind === 'refused') return { parts: allParts, refused: true };
    if (page.kind === 'stop') break;
    allParts.push(...page.parts);
    // Otherwise a foreign `next` would receive the key.
    url = page.next && hostAllowed(String(page.next), ALLOWED_REBRICKABLE_HOSTS) ? page.next : null;
    if (page.next && !url) log.error(`  Parts page ${pages}: next points to a foreign host, ${n} stays incomplete`);
    if (url) await sleep(500);
  }
  return { parts: allParts, refused: false };
}

async function scrapeInstructions(rb: RebrickableClient, setNumber: string) {
  const n = withVersion(setNumber);
  const { status, body } = await httpsGetRobust(
    rb,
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

async function getSetMinifigs(rb: RebrickableClient, setNumber: string) {
  const n = withVersion(setNumber);
  try {
    const key = await getRbKey(rb);
    if (!key) return [];
    await rb.method.throttle.background.waitForSlot();
    const { status, body } = await httpsGetRobust(
      rb,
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

async function getMinifigInfo(rb: RebrickableClient, figNumber: string) {
  const data = await rbGet(rb, `/lego/minifigs/${pathSegment(figNumber)}/`, RbMinifig);
  if (!data) return null;
  return {
    fig_number: data.set_num || figNumber,
    fig_name: data.name || null,
    image_url: data.set_img_url || null,
  };
}

async function getBrickColors(rb: RebrickableClient) {
  if (rb.colors) return rb.colors;
  const key = await getRbKey(rb);
  if (!key) return [];
  const { status, body } = await httpsGetRobust(
    rb,
    `${BASE}/lego/colors/?page_size=500`,
    { Authorization: `key ${key}` },
    15000,
  );
  if (status !== 200) return [];
  const data = checkResponse('Rebrickable', rbPage(RbColor), JSON.parse(body));
  rb.colors = data.results.map(c => ({ id: c.id, name: c.name ?? '', hex: c.rgb || null }));
  return rb.colors;
}

/** The parts of a minifig; null without key or answer (do not remember), an error is thrown. */
async function fetchMinifigParts(
  rb: RebrickableClient,
  figNumber: string,
): Promise<{ part_num: string; color_id: number; quantity: number; bl_part_num: string | null }[] | null> {
  const key = await getRbKey(rb);
  if (!key) return null;
  if (!(await dailyQuotaFree(rb.method))) {
    log.error(
      `[rebrickable] daily limit (${(await rb.method.quotaStatus('rebrickable')).limit}/day) reached — minifig parts for ${figNumber} skipped`,
    );
    return null;
  }
  await rb.method.throttle.foreground.waitForSlot();
  const { status, body } = await httpsGetRobust(
    rb,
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
async function lookupPart(rb: RebrickableClient, partNumber: string, colorId?: number | null) {
  const key = await getRbKey(rb);
  if (!key) return null;
  await rb.method.throttle.background.waitForSlot();
  const { status, body } = await httpsGetRobust(
    rb,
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
      await rb.method.throttle.background.waitForSlot();
      const colorResp = await httpsGetRobust(
        rb,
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
async function blPartToRb(rb: RebrickableClient, blId: string): Promise<string | null> {
  // Path 1: most parts carry the same number in both services; external_ids turns that guess
  // into a mapping.
  const direct = await rbGet(rb, `/lego/parts/${pathSegment(blId)}/`, RbPart);
  if (direct && carriesBlNumber(direct, blId)) return String(direct.part_num);

  // Path 2: the filter, with a cross-check.
  if (rb.filterIneffective) return null;
  const filtered = await rbGet(rb, '/lego/parts/', rbPage(RbPart), { bricklink_id: blId, page_size: 20 });
  if (!filtered) return null;
  // More than a thousand hits for ONE number cannot be what the filter
  // meant — then it was ignored.
  if (Number(filtered.count) > 1000) {
    rb.filterIneffective = true;
    return null;
  }
  for (const t of filtered.results ?? []) {
    if (carriesBlNumber(t, blId)) return String(t.part_num);
  }
  return null;
}

/** Whether the filter has meanwhile been recognized as ineffective — for the report. */
function blFilterIneffective(rb: RebrickableClient): boolean {
  return rb.filterIneffective;
}

/** A small request with the stored key — for the test button of the setup. */
async function checkRebrickableAccess(rb: RebrickableClient): Promise<void> {
  await rbGet(rb, '/lego/themes/', rbPage(RbTheme), { page_size: 1 });
}

/** One client per access: what it remembers applies only to it, not to the process. */
export function createRebrickable(method: ClientsAccess) {
  const r: RebrickableClient = { method, themes: new Map(), colors: null, filterIneffective: false };
  const bound =
    <A extends unknown[], E>(f: (r: RebrickableClient, ...a: A) => E) =>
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
    ...createRebrickableJobs(method, () => getRbKey(r)),
    blPartToRb: bound(blPartToRb),
    blFilterIneffective: bound(blFilterIneffective),
  };
}

export type Rebrickable = ReturnType<typeof createRebrickable>;

export { downloadFile, sleep, firstBlNumber, parseThrottleWait };
