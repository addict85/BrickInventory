// The one fetch to the own API, on its own so the share's code page loads it without api()'s error
// handling, cache and streams (generic/api.js re-exports it for everyone else).
import { LANG } from '../../i18n.js';
import { emit } from '../core/events.js';
import { receiveResponse, showConnection } from './connection.js';
import { guestRoute, isGuest } from '../core/share-mode.js';

/** A guest's call that has no read-only route: refused here, so not even a request leaves the page. */
const refused = () =>
  new Response(JSON.stringify({ success: false, code: 'share_read_only', error: '' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * Every own API call, so language, connection banner and the 401 apply to uploads and streams too. Throws
 * only on a network error or abort.
 * @param {string} method
 * @param {string} path without `/api`, e.g. `/v2/sets`
 * @param {{ body?: FormData | object | null, signal?: AbortSignal, headers?: Record<string, string>, cache?: RequestCache, keepalive?: boolean }} [o]
 * keepalive: the page may close before the answer; the browser refuses large bodies then, so they go without
 * @returns {Promise<Response>}
 */
export async function apiRaw(method, path, o = {}) {
  if (isGuest()) return guestCall(method, path, o);
  return ownCall(method, path, o);
}

/**
 * On a guest page a read with a guest route goes there, anything else is refused; an ended share is
 * announced once.
 * @param {string} method @param {string} path @param {Parameters<typeof apiRaw>[2]} o
 */
async function guestCall(method, path, o) {
  const route = guestRoute(method, path);
  if (!route) return refused();
  const res = await ownCall(method, route.path, o);
  if (res.status === 401 || res.status === 410) emit('shareEnded', res.clone());
  return res;
}

/** @param {string} method @param {string} path @param {Parameters<typeof apiRaw>[2]} [o] */
async function ownCall(method, path, o = {}) {
  /** @type {Record<string, string>} */
  const headers = { 'Accept-Language': LANG, ...o.headers };
  /** @type {RequestInit} */
  const init = { method, headers, credentials: 'same-origin' };
  if (o.body instanceof FormData) init.body = o.body;
  else if (o.body) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(o.body);
  }
  if (o.signal) init.signal = o.signal;
  if (o.cache) init.cache = o.cache;
  if (o.keepalive && String(init.body ?? '').length < 60_000) init.keepalive = true;
  let res;
  try {
    res = await fetch('/api' + path, init);
  } catch (e) {
    if (/** @type {{ name?: string } | null} */ (e)?.name !== 'AbortError') {
      console.warn('[api]', method, path, e);
      showConnection(false);
    }
    throw e;
  }
  // A kept copy is readable, but the server was not reached: writes stay locked with the offline band.
  if (res.headers?.get?.('x-offline-copy') === '1') showConnection(false);
  else receiveResponse();
  if (res.status === 401) emit('sessionEnded', path);
  return res;
}

/**
 * A JSON file of the web root, not the API: no session, CSRF header or guest route applies, and a
 * missing file is an error for the caller. @param {string} file a path below the web root
 * @returns {Promise<unknown>}
 */
export async function staticJson(file) {
  const res = await fetch(file, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
}
