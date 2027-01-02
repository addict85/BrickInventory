import { tText } from '../../i18n.js';
import { toast } from './messages.js';
import { fmtDate } from './format.js';
import { viewState } from '../core/view-state.js';
import { QUERYING_ACTIONS, WRITING_ACTIONS } from './action-kinds.js';
import { queryAll } from './dom.js';
/** @internal the offline test reads both lists from here */
export { READING_ACTIONS, WRITING_ACTIONS } from './action-kinds.js';

const connectionState = viewState(() => ({
  // The API wrapper reports every response here; the views know nothing about it. Offline the banner says
  // the page shows a state from a given time, or old numbers pass for current.
  /** @type {Date | null} */
  lastResponse: null,
  offline: false,
  /** @type {MutationObserver|null} */
  lockObserver: null,
}));

/** @param {boolean} reachable */
export function showConnection(reachable) {
  if (reachable && typeof navigator !== 'undefined' && navigator.onLine === false) reachable = false;
  const band = typeof document !== 'undefined' ? document.getElementById('offline-band') : null;
  if (!band) return;
  if (reachable) {
    if (connectionState.offline) backOnline();
    connectionState.offline = false;
    band.hidden = true;
    return;
  }
  connectionState.offline = true;
  // The app page keeps its "Why?" next to the text; the share page's band is the text itself.
  const text = band.querySelector('.offline-text') || band;
  text.textContent =
    offlineSince() +
    ' ' +
    // The page may name its own consequence: a share's guest has no changes to lock (views/share.html).
    tText(band.dataset.reasonKey || 'net.offline_locked');
  band.hidden = false;
  lockWrites(true);
}

function backOnline() {
  toast(tText('net.back'), 'success');
  lockWrites(false);
  // Whatever could not load without network now loads by itself.
  document.querySelectorAll(':is(.tab.active, .ovl.open) .error-state [data-reading]').forEach(k => {
    if (k instanceof HTMLElement) k.click();
  });
  // So does the next page of a list: the message below it promises that (components/list-pager.js).
  for (const box of document.querySelectorAll('.tab.active .more-failed')) box.dispatchEvent(new Event('backonline'));
}

function offlineSince() {
  const last = connectionState.lastResponse;
  if (!last) return tText('net.offline');
  const today = new Date(last).toDateString() === new Date().toDateString();
  const since = today ? tText('net.today', { time: fmtDate(last, 'time') }) : fmtDate(last, 'datetime');
  return tText('net.offline_since', { time: since });
}

// Offline the writing controls are locked and name the banner via aria-describedby. Whether a button
// writes is decided by its action, not its name; autosave fields count too. So are search and filter fields
// the server answers: left open, the list below would not follow them.
const SERVED =
  'button, [data-server-search], input[type=file], .import-menu > summary, [data-click], [data-change], [data-input], [data-blur]';

// File choice and import menu always lead to an upload; buttons without data-click (wired by id)
// carry data-writing in the markup. Login needs no lock offline, it shows its own error.
const ALWAYS_WRITING = 'input[type=file], .import-menu > summary, [data-writing]';

const NOT_LOCK = '#login-screen, .toast';

/** Whether a control changes server state: by its action, its file choice or data-writing. The guest of a
 * share (generic/read-only.js) never sees one. @param {Element} k */
export function writes(k) {
  if (k.closest(NOT_LOCK)) return false;
  if (k.matches(ALWAYS_WRITING)) return true;
  return acts(k, WRITING_ACTIONS);
}

/** @param {Element} k @param {ReadonlySet<string>} actions */
const acts = (k, actions) =>
  ['data-click', 'data-change', 'data-input', 'data-blur'].some(a => actions.has(k.getAttribute(a) || ''));

/** @param {Element} k */
const needsServer = k => writes(k) || k.matches('[data-server-search]') || acts(k, QUERYING_ACTIONS);

/** @param {Element|Document} root */
function lockWithin(root) {
  const self = root instanceof Element && root.matches(SERVED) ? [root] : [];
  /** @type {HTMLElement[]} */ ([...self, ...root.querySelectorAll(SERVED)]).forEach(k => {
    if ((knowsDisabled(k) && k.disabled) || k.dataset.offlineLocked || !needsServer(k)) return;
    if (knowsDisabled(k)) k.disabled = true;
    else {
      k.setAttribute('aria-disabled', 'true');
      if (k.tagName === 'SUMMARY') k.parentElement?.removeAttribute('open');
    }
    k.dataset.offlineLocked = '1';
    k.setAttribute('aria-describedby', ((k.getAttribute('aria-describedby') || '') + ' offline-band').trim());
  });
}

/**
 * @param {Element} k
 * @returns {k is HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement}
 */
function knowsDisabled(k) {
  return (
    k instanceof HTMLButtonElement ||
    k instanceof HTMLInputElement ||
    k instanceof HTMLSelectElement ||
    k instanceof HTMLTextAreaElement
  );
}

// <summary> and the tiles' delete cross (<span>) know no disabled: click and keyboard would otherwise still
// trigger them. Intercepted before the event delegation in actions.js.
if (typeof document !== 'undefined')
  document.addEventListener(
    'click',
    e => {
      const t = /** @type {Element} */ (e.target);
      if (t?.closest?.('[data-offline-locked][aria-disabled]')) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );

/** @param {boolean} on */
function lockWrites(on) {
  if (typeof document === 'undefined') return;
  document.documentElement.toggleAttribute('data-offline', on);
  if (on) {
    lockWithin(document);
    if (!connectionState.lockObserver && typeof MutationObserver !== 'undefined') {
      connectionState.lockObserver = new MutationObserver(m => {
        for (const x of m) for (const n of x.addedNodes) if (n.nodeType === 1) lockWithin(/** @type {Element} */ (n));
      });
      connectionState.lockObserver.observe(document.body, { childList: true, subtree: true });
    }
    return;
  }
  connectionState.lockObserver?.disconnect();
  connectionState.lockObserver = null;
  queryAll('[data-offline-locked]').forEach(k => {
    if (knowsDisabled(k)) k.disabled = false;
    else k.removeAttribute('aria-disabled');
    delete k.dataset.offlineLocked;
    const rest = (k.getAttribute('aria-describedby') || '').split(/\s+/).filter(x => x && x !== 'offline-band');
    if (rest.length) k.setAttribute('aria-describedby', rest.join(' '));
    else k.removeAttribute('aria-describedby');
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => showConnection(false));
  window.addEventListener('online', () => showConnection(true));
}

/** Without network right now: the banner is up, or the browser itself knows it is offline. */
export function isOffline() {
  return connectionState.offline || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

/** A response arrived: remember the time (for "state of …") and clear the banner. */
export function receiveResponse() {
  connectionState.lastResponse = new Date();
  showConnection(true);
}
