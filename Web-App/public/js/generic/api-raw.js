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
 * Every path to the own API runs through here: language, connection banner and the end of the session (401) then
 * apply to uploads, downloads and streams too. Only throws on a network error or abort; the caller checks
 * the status.
 * @param {string} method
 * @param {string} path  without `/api`, e.g. `/v2/sets`
 * @param {{ body?: FormData | object | null, signal?: AbortSignal, headers?: Record<string, string>, cache?: RequestCache }} [o]
 * @returns {Promise<Response>}
 */
export async function apiRaw(method, path, o = {}) {
  if (isGuest()) return guestCall(method, path, o);
  return ownCall(method, path, o);
}

/**
 * The owner's code on a share's guest page: a read with a guest route goes there (and its answer may be
 * adapted to the owner's shape), anything else is refused on the page. A share that ended (401, 410)
 * is announced once, with its answer, for the page to say why.
 * @param {string} method @param {string} path @param {Parameters<typeof apiRaw>[2]} o
 */
async function guestCall(method, path, o) {
  const route = guestRoute(method, path);
  if (!route) return refused();
  if (route.local) return new Response(JSON.stringify({ success: true, ...route.local }), { status: 200 });
  const res = await ownCall(method, route.path, o);
  if (res.status === 401 || res.status === 410) emit('shareEnded', res.clone());
  if (!route.adapt || !res.ok) return res;
  const body = route.adapt(await res.json());
  return new Response(JSON.stringify(body), { status: res.status, headers: res.headers });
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
  receiveResponse();
  if (res.status === 401) emit('sessionEnded', path);
  return res;
}
