// Saving what an owned set lacks: the build list reports every change, one request at a time carries the
// newest list. The set detail waits for it, so its count never shows the state before the last change.

import { subscribe } from '../core/events.js';
import { viewState } from '../core/view-state.js';
import { api } from '../generic/api.js';
import { showError } from '../generic/messages.js';

/** @typedef {import('../../../frontend-types/contract').MissingPartsInput} MissingList */

const TYPING_MS = 600;
const RETRY_MS = 10_000;

const saves = viewState(() => ({
  /** The newest list per set the server does not have yet. @type {Map<string, MissingList>} */
  unsaved: new Map(),
  /** @type {ReturnType<typeof setTimeout> | null} */
  timer: null,
  /** @type {Promise<void> | null} */
  running: null,
}));

/** The list this page still has to save: newer than what the server answers. @param {string} setNumber */
export const unsavedMissing = setNumber => saves.unsaved.get(setNumber);

/** @param {number} ms */
function saveIn(ms) {
  if (saves.timer !== null) clearTimeout(saves.timer);
  saves.timer = setTimeout(flushMissing, ms);
}

/** @param {string} setNumber @param {MissingList} list */
export function rememberMissing(setNumber, list) {
  saves.unsaved.set(setNumber, list);
  saveIn(TYPING_MS);
}

/** Without a connection the list stays and is tried again; any other refusal would only repeat itself.
 * @param {string} setNumber @param {MissingList} list @param {boolean} leaving */
async function saveOne(setNumber, list, leaving) {
  const d = await api('PUT', `/v2/sets/${encodeURIComponent(setNumber)}/missing-parts`, list, { keepalive: leaving });
  if (d.success || !('networkError' in d)) {
    if (saves.unsaved.get(setNumber) === list) saves.unsaved.delete(setNumber);
  } else if (saves.timer === null) saveIn(RETRY_MS);
  if (!d.success) showError(d);
}

/** @param {boolean} leaving */
async function saveAll(leaving) {
  for (const [setNumber, list] of [...saves.unsaved]) await saveOne(setNumber, list, leaving);
}

/** Saves what waits, at once; null when there is nothing to wait for.
 * @param {{ leaving?: boolean }} [o] leaving: the page may go before the answer comes
 * @returns {Promise<void> | null} */
export function flushMissing(o = {}) {
  if (saves.timer !== null) clearTimeout(saves.timer);
  saves.timer = null;
  if (!saves.unsaved.size) return saves.running;
  const before = saves.running;
  // A page on its way out gets no second turn to wait for the request before.
  const turn = (before && !o.leaving ? before : Promise.resolve())
    .then(() => saveAll(!!o.leaving))
    .finally(() => {
      if (saves.running === turn) saves.running = null;
    });
  saves.running = turn;
  return turn;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushMissing({ leaving: true });
  });
  window.addEventListener('pagehide', () => flushMissing({ leaving: true }));
  window.addEventListener('online', () => flushMissing());
}
// The lists belong to the account that typed them.
subscribe('loggedOut', () => {
  saves.unsaved.clear();
  if (saves.timer !== null) clearTimeout(saves.timer);
  saves.timer = null;
});
