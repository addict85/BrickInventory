// The guest page of a share (docs/sharing.md) in a small bundle; the token arrives in the fragment and
// leaves the address bar at once.

import { LANG, applyLang, loadAreaTexts, registerAreaTexts, restOfLanguage, tText } from '../i18n.js';
import { apiRaw } from './generic/api-raw.js';
import { tabStored } from './core/storage.js';
import { subscribe } from './core/events.js';
import { queryAll } from './generic/dom.js';
import { offlineStart } from './generic/offline-start.js';

/** The release build of the Android app; a debug build is not offered the hand-over. */
const APP_PACKAGE = 'ch.brickinventoryapp';
const TOKEN_KEY = 'bim_share_token';

/** By id, without dom.js: whatever this page shares with the guest view lands in the code page's start.
 * @param {string} id */
const byId = id => /** @type {HTMLInputElement} */ (document.getElementById(id));

/**
 * Locked while it runs; a second click would mail a second code.
 * @template T @param {string} id @param {() => Promise<T>} work @returns {Promise<T>}
 */
async function busy(id, work) {
  const b = byId(id);
  b.disabled = true;
  b.setAttribute('aria-busy', 'true');
  try {
    return await work();
  } finally {
    b.disabled = false;
    b.removeAttribute('aria-busy');
  }
}

/** @type {{ token: string | null, fp: string | null, web: boolean, tried: boolean, fresh: boolean, guest: Promise<typeof import('./guest-app.js')> | null, retry?: ReturnType<typeof setTimeout> }} */
const state = { token: null, fp: null, web: false, tried: false, fresh: false, guest: null };

/** The fragment once, then out of the address bar: a screenshot or a shared screen shows no token. */
function readFragment() {
  const p = new URLSearchParams(location.hash.slice(1));
  const token = p.get('t');
  state.fp = p.get('fp');
  state.web = p.get('web') === '1';
  state.tried = p.get('tried') === '1';
  state.fresh = !!token;
  if (token) {
    tabStored.set(TOKEN_KEY, token);
    history.replaceState(null, '', '/share');
  }
  state.token = token || tabStored.get(TOKEN_KEY) || null;
}

/** Through api.js like every call; the guest's credential is the cookie the server set.
 * @param {string} method @param {string} path @param {object} [body] */
async function call(method, path, body) {
  try {
    const r = await apiRaw(method, `/v2${path}`, body ? { body } : {});
    const data = await r.json().catch(() => ({}));
    return { status: r.status, ...data };
  } catch (_) {
    return { status: 0, success: false, error: tText('api.unreachable') };
  }
}

/** @typedef {'loading' | 'landing' | 'ended' | 'unreachable' | 'viewer'} Page */

/** One page at a time: the ones in views/share.html marked data-page.
 * @param {Page} which @param {boolean} [moved] the guest's step led here: the focus follows */
function show(which, moved) {
  const pages = queryAll('[data-page]');
  for (const el of pages) el.hidden = el.id !== `share-${which}`;
  // The bar and the open dialogs belong to the viewer alone.
  document.documentElement.toggleAttribute('data-viewing', which === 'viewer');
  if (which !== 'viewer') for (const d of document.querySelectorAll('.ovl.open')) d.classList.remove('open');
  if (moved) focusPage(which);
}

/** After the guest's own step the hidden control took the focus along; the new page's heading gets it,
 * for the viewer the open view's title as after a choice in the app's menu. @param {Page} page */
function focusPage(page) {
  const heading = /** @type {HTMLElement | null} */ (
    document.querySelector(page === 'viewer' ? '.tab.active .ptitle' : `#share-${page} h1`)
  );
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

/** With the keys on the page, a language switch retranslates both. @param {string} title @param {string} text
 * @param {boolean} [moved] */
function endedPage(title, text, moved) {
  for (const [id, key] of /** @type {const} */ ([
    ['share-ended-title', title],
    ['share-ended-text', text],
  ])) {
    byId(id).dataset.i18n = key;
    byId(id).textContent = tText(key);
  }
  show('ended', moved);
}

/**
 * Revoked and expired say so; anything else asks for the link again.
 * @param {{ code?: string, error?: string }} r @param {boolean} [moved] the guest's step led here
 */
function ended(r, moved) {
  const key =
    r.code === 'share_revoked' ? 'share.revoked' : r.code === 'share_expired' ? 'share.expired' : 'share.no_link';
  endedPage('share.ended_title', key, moved);
}

/** @param {string} id @param {string} text */
function message(id, text) {
  const el = byId(id);
  el.textContent = text;
  el.hidden = !text;
}

/**
 * The app's own scheme with a fixed package. Another app could still register the scheme, so the link carries no
 * token, only a sealed handoff the server takes back once within two minutes (src/shares/handoff.ts).
 * @param {'web=1' | 'tried=1'} mark @returns {Promise<string | null>}
 */
async function appIntent(mark) {
  const r = await call('POST', '/share/handoff', { token: state.token });
  if (!r.success) return null;
  const fp = state.fp ? `&fp=${encodeURIComponent(state.fp)}` : '';
  const fallback = `${location.origin}/share#t=${encodeURIComponent(state.token ?? '')}${fp}&${mark}`;
  return (
    `intent://share/${location.host}?h=${encodeURIComponent(r.handoff)}${fp}#Intent;scheme=brickinventory;` +
    `package=${APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallback)};end`
  );
}

/** Only Android's app takes the hand-over; `web=1` says the guest chose the browser. */
const android = () => /Android/i.test(navigator.userAgent) && !state.web;

/** The button „In der App öffnen“ wherever a token is known; the handoff is made on the tap, not before.
 * @param {string} box */
function offerApp(box) {
  byId(box).hidden = !(android() && state.token);
}

/** @param {MouseEvent} e */
async function handToApp(e) {
  e.preventDefault();
  const link = await appIntent('web=1');
  if (link) location.href = link;
}

/** @param {boolean} [moved] */
function landing(moved) {
  show('landing', moved);
  offerApp('share-app');
}

/** @this {HTMLButtonElement} */
function requestCode() {
  return busy(this.id, sendCode);
}

async function sendCode() {
  message('share-error', '');
  const r = await call('POST', '/share/open', { token: state.token, client: 'web' });
  if (r.status === 410) return ended(r, true);
  if (!r.success) return message('share-error', r.error || tText('share.failed'));
  message('share-hint', tText('share.code_sent'));
  byId('share-request').hidden = true;
  byId('share-code-form').hidden = false;
  byId('share-code').focus();
}

/** A wrong or missing code stands at its field, as fieldError() does in the app; typing clears it.
 * @param {string} text */
function codeError(text) {
  message('share-error', text);
  byId('share-code').setAttribute('aria-invalid', 'true');
}

/** @param {Event} e */
async function confirmCode(e) {
  e.preventDefault();
  message('share-error', '');
  const code = byId('share-code').value.trim();
  if (!code) return codeError(tText('share.code_missing'));
  const r = await busy('share-confirm', () =>
    call('POST', '/share/confirm', { token: state.token, code, client: 'web' }),
  );
  if (r.status === 410) return ended(r, true);
  if (!r.success) return codeError(r.error || tText('share.failed'));
  tabStored.remove(TOKEN_KEY);
  // The session now holds; its information names the owner's currency as well.
  const info = await call('GET', '/share/info');
  await viewer(info.success ? info.share : r.share);
  focusPage('viewer');
}

// The owner's views need the texts the delivered dictionary leaves out (i18n.js restOfLanguage), in
// every language switched to later as well.
registerAreaTexts((area, lang) =>
  area === 'app' ? restOfLanguage(lang) : Promise.reject(new Error(`area ${area} is not on the share page`)),
);

/** The owner's views as a chunk: the code page needs none of them. */
function guestView() {
  state.guest ??= loadAreaTexts('app').then(() => import('./guest-app.js'));
  return state.guest;
}

/** @param {Parameters<Awaited<ReturnType<typeof guestView>>['startGuestApp']>[0]} share */
async function viewer(share) {
  show('viewer');
  byId('share-logout').hidden = false;
  offerApp('share-viewer-app');
  // Only who sees the share comes back to this page; an expired link installs nothing.
  offlineStart('/share-sw.js', '/share');
  (await guestView()).startGuestApp(share);
}

async function logout() {
  await call('POST', '/share/logout', {});
  tabStored.remove(TOKEN_KEY);
  byId('share-logout').hidden = true;
  // His own choice: "not available" would read as if the owner had taken the share back.
  endedPage('share.logged_out_title', 'share.logged_out', true);
}

function bind() {
  byId('share-request').addEventListener('click', requestCode);
  byId('share-again').addEventListener('click', requestCode);
  byId('share-code-form').addEventListener('submit', confirmCode);
  byId('share-code').addEventListener('input', () => byId('share-code').removeAttribute('aria-invalid'));
  byId('share-retry').addEventListener('click', () => openShare(true));
  byId('share-logout').addEventListener('click', logout);
  byId('share-app-link').addEventListener('click', handToApp);
  byId('share-viewer-app').addEventListener('click', handToApp);
  const lang = byId('share-lang');
  lang.value = LANG;
  lang.addEventListener('change', () => applyLang(lang.value, false));
  // The view, its search and filter stay; only the words change (applyLang may first load the file).
  subscribe('languageChanged', () => {
    lang.value = LANG;
  });
  // Revoked or expired while the viewer is open: its next call says so, and the page with it.
  subscribe('shareEnded', async res => {
    if (byId('share-viewer').hidden) return;
    ended(await res.json().catch(() => ({})), true);
  });
}

async function start() {
  // A second link opened in this tab changes only the fragment: start over with its token.
  window.addEventListener('hashchange', () => {
    if (/(^#|&)t=/.test(location.hash)) location.reload();
  });
  applyLang(LANG, false);
  bind();
  readFragment();
  // First thing: Chrome lets a page from another app hand over to an app without a tap only briefly, and the
  // handoff is one short request. `tried=1` never tries again; the button stays for a slow answer.
  if (android() && state.fresh && !state.tried) {
    const link = await appIntent('tried=1');
    if (link) location.replace(link);
  }
  window.addEventListener('online', () => {
    if (!byId('share-unreachable').hidden) void openShare();
  });
  await openShare();
}

/** While the server cannot be reached, a new try every so often; `online` and the button try at once. */
const RETRY_MS = 15_000;

/**
 * Which page the share opens on: its viewer, its end, the code, or that the server is away.
 * @param {boolean} [moved] the guest was on the page about the server, which now gives way
 */
async function openShare(moved = byId('share-unreachable').contains(document.activeElement)) {
  clearTimeout(state.retry);
  // Off the page about the server while asking: the button, `online` and the timer cannot meet.
  show('loading');
  const r = await call('GET', '/share/info');
  if (r.success) {
    await viewer(r.share);
    if (moved) focusPage('viewer');
    return;
  }
  if (r.status === 410) return ended(r, moved);
  // Without an answer the session may well hold: asking for the link would send the guest the wrong way.
  if (r.status === 0 || r.status >= 500) {
    show('unreachable', moved);
    state.retry = setTimeout(() => openShare(), RETRY_MS);
    return;
  }
  if (!state.token) return ended({}, moved);
  landing(moved);
}

start();
