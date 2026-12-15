// The guest page of a read-only share (views/share.html, docs/sharing.md): link, code and hand-over in this
// small bundle; the owner's views load as a chunk (guest-app.js) once the share is open. The token
// arrives in the fragment and leaves the address bar at once.

import { LANG, applyLang, tRaw } from '../i18n.js';
import { apiRaw } from './generic/api-raw.js';
import { tabStored } from './core/storage.js';
import { subscribe } from './core/events.js';

/** The release build of the Android app; a debug build is not offered the hand-over. */
const APP_PACKAGE = 'ch.brickinventoryapp';
const TOKEN_KEY = 'bim_share_token';

/** By id, without dom.js: whatever this page shares with the guest view lands in the code page's start.
 * @param {string} id */
const G = id => /** @type {HTMLInputElement} */ (document.getElementById(id));

/**
 * Locked while it runs; a second click would mail a second code.
 * @template T @param {string} id @param {() => Promise<T>} work @returns {Promise<T>}
 */
async function busy(id, work) {
  const b = G(id);
  b.disabled = true;
  b.setAttribute('aria-busy', 'true');
  try {
    return await work();
  } finally {
    b.disabled = false;
    b.removeAttribute('aria-busy');
  }
}

/** @type {{ token: string | null, fp: string | null, web: boolean, tried: boolean, fresh: boolean, guest: Promise<typeof import('./guest-app.js')> | null }} */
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
    return { status: 0, success: false, error: tRaw('api.unreachable') };
  }
}

/** @param {'landing' | 'ended' | 'viewer'} which */
function show(which) {
  G('share-landing').hidden = which !== 'landing';
  G('share-ended').hidden = which !== 'ended';
  G('share-viewer').hidden = which !== 'viewer';
  // The bar and the open dialogs belong to the viewer alone.
  document.documentElement.toggleAttribute('data-viewing', which === 'viewer');
  if (which !== 'viewer') for (const d of document.querySelectorAll('.ovl.open')) d.classList.remove('open');
}

/** Revoked and expired say so; anything else asks for the link again. @param {{ code?: string, error?: string }} r */
function ended(r) {
  const key =
    r.code === 'share_revoked' ? 'share.revoked' : r.code === 'share_expired' ? 'share.expired' : 'share.no_link';
  G('share-ended-text').textContent = tRaw(key);
  show('ended');
}

/** @param {string} id @param {string} text */
function message(id, text) {
  const el = G(id);
  el.textContent = text;
  el.hidden = !text;
}

/**
 * Hand-over to the app on Android: the app's own scheme with a fixed package, so only the real app gets
 * it and no https filter is needed; a brickinventory:// link reaches no server, so the token may sit in
 * its query. Whenever the app does not open, the browser loads the fallback: this page with `mark`
 * (docs/sharing.md). @param {'web=1' | 'tried=1'} mark
 */
function appIntent(mark) {
  const fp = state.fp ? `&fp=${encodeURIComponent(state.fp)}` : '';
  const token = encodeURIComponent(state.token ?? '');
  const fallback = `${location.origin}/share#t=${token}${fp}&${mark}`;
  return (
    `intent://share/${location.host}?t=${token}${fp}#Intent;scheme=brickinventory;package=${APP_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(fallback)};end`
  );
}

/** Only Android's app takes the hand-over; `web=1` says the guest chose the browser. */
const android = () => /Android/i.test(navigator.userAgent) && !state.web;

/** The button „In der App öffnen“ wherever a token is known. @param {string} box @param {string} [link] */
function offerApp(box, link = box) {
  const on = android() && state.token;
  G(box).hidden = !on;
  if (on) /** @type {HTMLAnchorElement} */ (/** @type {unknown} */ (G(link))).href = appIntent('web=1');
}

function landing() {
  show('landing');
  offerApp('share-app', 'share-app-link');
}

/** @this {HTMLButtonElement} */
function requestCode() {
  return busy(this.id, sendCode);
}

async function sendCode() {
  message('share-error', '');
  const r = await call('POST', '/share/open', { token: state.token, client: 'web' });
  if (r.status === 410) return ended(r);
  if (!r.success) return message('share-error', r.error || tRaw('share.failed'));
  message('share-hint', tRaw('share.code_sent'));
  G('share-request').hidden = true;
  G('share-code-form').hidden = false;
  G('share-code').focus();
}

/** @param {Event} e */
async function confirmCode(e) {
  e.preventDefault();
  message('share-error', '');
  const code = G('share-code').value.trim();
  if (!code) return message('share-error', tRaw('share.code_missing'));
  const r = await busy('share-confirm', () =>
    call('POST', '/share/confirm', { token: state.token, code, client: 'web' }),
  );
  if (r.status === 410) return ended(r);
  if (!r.success) return message('share-error', r.error || tRaw('share.failed'));
  tabStored.remove(TOKEN_KEY);
  // The session now holds; its information names the owner's currency as well.
  const info = await call('GET', '/share/info');
  viewer(info.success ? info.share : r.share);
}

/** The owner's views as a chunk: the code page needs none of them. */
function guestView() {
  state.guest ??= import('./guest-app.js');
  return state.guest;
}

/** @param {any} share */
async function viewer(share) {
  show('viewer');
  G('share-logout').hidden = false;
  offerApp('share-viewer-app');
  (await guestView()).startGuestApp(share);
}

async function logout() {
  await call('POST', '/share/logout', {});
  tabStored.remove(TOKEN_KEY);
  G('share-logout').hidden = true;
  G('share-ended-text').textContent = tRaw('share.logged_out');
  show('ended');
}

function bind() {
  G('share-request').addEventListener('click', requestCode);
  G('share-again').addEventListener('click', requestCode);
  G('share-code-form').addEventListener('submit', confirmCode);
  G('share-logout').addEventListener('click', logout);
  const lang = G('share-lang');
  lang.value = LANG;
  lang.addEventListener('change', () => applyLang(lang.value, false));
  // The view, its search and filter stay; only the words change (applyLang may first load the file).
  subscribe('languageChanged', () => {
    lang.value = LANG;
  });
  // Revoked or expired while the viewer is open: its next call says so, and the page with it.
  subscribe('shareEnded', async res => {
    if (G('share-viewer').hidden) return;
    ended(await res.json().catch(() => ({})));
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
  // Once per link from the invitation, a guest session or not, and before anything is awaited: Chrome lets
  // a page opened from another app pass on to an app without a tap only for a short while. Blocked or without
  // the app, Chrome loads the fallback with `tried=1`, which never tries again; a reload carries no fragment.
  if (android() && state.fresh && !state.tried) location.replace(appIntent('tried=1'));
  const r = await call('GET', '/share/info');
  if (r.success) return viewer(r.share);
  if (r.status === 410) return ended(r);
  if (!state.token) return ended({});
  landing();
}

start();
