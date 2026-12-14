// The one fetch to the own API, on its own so the share's code page loads it without api()'s error
// handling, cache and streams (generic/api.js re-exports it for everyone else).
import { LANG } from '../../i18n.js';
import { emit } from '../core/events.js';
import { receiveResponse, showConnection } from './connection.js';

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
