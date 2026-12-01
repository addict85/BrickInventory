// A write that answers as a server-sent stream (adding a set, CSV import): the request, the
// line-by-line reading and the one running stream, which "Cancel" aborts.
import { apiRaw } from './api.js';
import { G } from './dom.js';
import { viewState } from './view-state.js';
const importStreamState = viewState(() => ({
  /** @typedef {import('./progress-steps.js').SseEvent} SseEvent */
  /** The running event stream (capture set) — so that "cancel" can end it. */
  /** @type {AbortController | null} */
  activeAbort: null,
}));

export function streamDone() {
  importStreamState.activeAbort = null;
  G('btn-cancel-import').style.display = 'none';
}

/** Cancelable event stream (POST with JSON body); a cancel ends without an error.
 * @param {string} path @param {object} body @param {(ev: SseEvent) => void} onEvent
 * @returns {Promise<void>} */
export function streamRequest(path, body, onEvent) {
  const ac = new AbortController();
  importStreamState.activeAbort = ac;
  G('btn-cancel-import').style.display = 'inline-flex';
  return apiRaw('POST', path, { body, signal: ac.signal })
    .then(res => readSSE(res, onEvent, ac.signal))
    .catch(e => {
      if (e.name !== 'AbortError') throw e;
    });
}

/** The `data:` lines of an event stream; an unreadable line is skipped.
 * @template T @param {string[]} lines @param {(e: T) => void} onEvent */
function dispatchLines(lines, onEvent) {
  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    try {
      onEvent(JSON.parse(line.slice(6)));
    } catch {}
  }
}

/**
 * @param {Response} res
 * @param {(ev: SseEvent) => void} onEvent
 * @param {AbortSignal} signal
 */
async function readSSE(res, onEvent, signal) {
  // If the server answers with JSON instead of a stream, the matter is decided (e.g.: set already in
  // scope). The response goes through as one event; otherwise the display would wait for a data: line that
  // never comes.
  if ((res.headers.get('content-type') || '').includes('application/json')) {
    const data = await res.json().catch(() => null);
    if (data) onEvent({ step: data.success === false ? 'error' : 'done', ...data });
    return;
  }
  if (!res.body) return;
  const reader = res.body.getReader(),
    dec = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      dispatchLines(lines, onEvent);
    }
  } catch (e) {
    if (/** @type {Error} */ (e).name !== 'AbortError') throw e;
  } finally {
    try {
      reader.cancel();
    } catch (_) {}
  }
}

/** "Cancel": the running stream ends on the client; the server is told separately. */
export function abortStream() {
  importStreamState.activeAbort?.abort();
  importStreamState.activeAbort = null;
}
