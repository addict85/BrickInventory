import { WORKER_LISTS } from './offline-lists.js';
import { tabStored } from '../core/storage.js';
import { tText } from '../../i18n.js';
import { emit } from '../core/events.js';
import { rememberSessionEnd } from './messages.js';
import { apiRaw } from './api-raw.js';
import { whenIdle } from '../core/main-thread.js';
import { isGuest } from '../core/share-mode.js';

export { apiRaw };

// The wrapper around the own API. Every call goes through here, so that language, connection banner, session end and
// cache apply the same way for all.

/**
 * For a response whose own fields (e.g. `status`) api() would overwrite. null on any failure.
 * @template {string} M
 * @template {string} P
 * @param {M} method @param {P} path
 * @returns {Promise<import('../../../frontend-types/api').ApiData<M, P>>}
 */
export async function apiData(method, path) {
  try {
    const r = await apiRaw(method, path);
    return r.ok ? await r.json() : null;
  } catch (_) {
    return null;
  }
}

/** An error body without `success`: the status and a sentence are added. @param {Record<string, unknown>} data
 * @param {number} status */
function failedBody(data, status) {
  return {
    ...data,
    success: false,
    status,
    error: String(data.error || tText('api.server_error', { status })),
    ...(data.error ? {} : { errorCode: status }),
  };
}

/** A proxy's error page or an empty body: only the status is known, and it goes behind "Details".
 * @param {boolean} ok @param {number} status */
function notJson(ok, status) {
  if (ok) return { success: false, status, error: tText('api.unexpected') };
  return { success: false, status, error: tText('api.server_error', { status }), errorCode: status };
}

/** What the session reacts to: an ended session, a password change or a second factor that is due.
 * @param {number} status @param {string} path @param {Record<string, unknown> | null} data */
function afterResponse(status, path, data) {
  if (status === 401 && data?.error && !/^\/v2\/auth\/(me|login)/.test(path)) rememberSessionEnd(String(data.error));
  if (status === 403 && data?.code === 'password_change_required') emit('passwordChangeRequired');
  if (status === 403 && data?.code === 'second_factor_mandatory') emit('secondFactorRequired');
}

/** A failure without `success` becomes one like the server's; every body learns its status.
 * @param {Response} res @param {Record<string, unknown>} data */
function stampStatus(res, data) {
  if (res.status === 429) data.waitSec = Number(res.headers.get('Retry-After')) || 0;
  if (!res.ok && data.success === undefined) return failedBody(data, res.status);
  data.status = res.status;
  return null;
}

/**
 * Never throws: every failure comes as `{ success: false, error, status }`, like the server's. Typed by the
 * contract when the path is a literal or template.
 * @template {string} M
 * @template {string} P
 * @param {M} method
 * @param {P} path
 * @param {FormData | object | null} [body]
 * @param {{ signal?: AbortSignal, cache?: RequestCache, headers?: Record<string, string>, keepalive?: boolean }} [o]
 * @returns {Promise<import('../../../frontend-types/api').ApiResponse<M, P>>}
 */
export async function api(method, path, body, o = {}) {
  let res;
  try {
    res = await apiRaw(method, path, { ...o, body: body ?? null });
  } catch (_) {
    const alt = method === 'GET' ? offCache(path) : null;
    if (alt) return { ...alt, offCache: true };
    return { success: false, error: tText('api.unreachable'), networkError: true, status: 0 };
  }
  /** @type {Record<string, unknown> | null} */
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    console.warn('[api]', method, path, 'response is not JSON (status ' + res.status + ')');
    return notJson(res.ok, res.status);
  }
  const failed = data && typeof data === 'object' ? stampStatus(res, data) : null;
  if (failed) return failed;
  if (method === 'GET' && res.ok && data?.success !== false) inCache(path, data);
  afterResponse(res.status, path, data);
  return /** @type {import('../../../frontend-types/api').ApiResponse<M, P>} */ (/** @type {unknown} */ (data));
}

/**
 * null without EventSource, then the caller polls; on a break the stream closes and `error` decides.
 * @template {string} P
 * @param {P} path without `/api`, e.g. `/v2/sets/import/csv/stream`
 * @param {{ event: (e: import('../../../frontend-types/api').StreamEvent<P>) => void, error: () => void }} o
 * @returns {{ close: () => void } | null}
 */
export function stream(path, o) {
  if (typeof EventSource === 'undefined') return null;
  let es;
  try {
    es = new EventSource('/api' + path, { withCredentials: true });
  } catch (e) {
    console.warn('[stream]', path, e);
    return null;
  }
  const source = es;
  source.onmessage = m => {
    let e;
    try {
      e = JSON.parse(m.data);
    } catch (_) {
      console.warn('[stream]', path, 'event is not JSON');
      return;
    }
    o.event(e);
  };
  source.onerror = () => {
    source.close();
    o.error();
  };
  return { close: () => source.close() };
}

/**
 * Message text for an exception from fetch(). The browser says "Failed to fetch" or "NetworkError…"; the
 * user should read what it means.
 * @param {unknown} e
 */
export function errorMessage(e) {
  const text = String(/** @type {{ message?: unknown } | null} */ (e)?.message ?? e ?? '');
  if (
    // Whole messages of the browsers (Chrome, Firefox, Safari, React Native), not parts: an own message such as
    // "Download failed" would otherwise read as "no connection".
    /^(?:failed to fetch|networkerror\b|load failed$|network request failed$)/i.test(text) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
  )
    return tText('api.unreachable');
  return text || tText('common.unknown_error');
}

// Offline, lists show this tab's last state instead of an error; sessionStorage ends with the tab or logout.
const ZS = 'bim_api:';

const ZS_PATHS = /^\/v2\/(wanted|sets|stats|parts|minifigs|finance\/|catalog\/sets\?)/;

/** What the service worker keeps once it controls the page, the tab need not store again. The guest page's worker
 * (/share-sw.js) keeps no lists. */
const workerKeeps = (/** @type {string} */ path) =>
  !isGuest() && !!globalThis.navigator?.serviceWorker?.controller && WORKER_LISTS.has(path.split('?')[0] ?? '');

/** @param {string} path @param {unknown} data */
function inCache(path, data) {
  if (!ZS_PATHS.test(path) || workerKeeps(path)) return;
  // Serialising and storing a long list takes a while (a page of 500 valued sets on a phone some 45 ms): once
  // the page has drawn and nobody waits for the main thread.
  whenIdle(5000).then(() => {
    try {
      const s = JSON.stringify(data);
      if (s.length < 400_000) tabStored.set(ZS + path, s);
    } catch (_) {
      /* full or blocked: then without */
    }
  });
}

/** @param {string} path */
function offCache(path) {
  const s = tabStored.get(ZS + path);
  try {
    return s ? JSON.parse(s) : null;
  } catch (_) {
    return null;
  }
}

export function emptyCache() {
  for (const k of tabStored.keys()) if (k.startsWith(ZS)) tabStored.remove(k);
}
