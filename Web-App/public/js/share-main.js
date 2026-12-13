// The guest page of a read-only share (share.html, docs/sharing.md). Its own small bundle: none of the
// app's views, no edit control. The token arrives in the fragment and leaves the address bar at once.

import { LANG, applyLang, t, tRaw } from '../i18n.js';
import { apiRaw } from './generic/api.js';
import { html, joinHtml } from './core/escaping.js';
import { G, setHtml } from './generic/dom.js';
import { fmtDate, fmtMoney } from './generic/format.js';
import { imgUrl, PLACEHOLDER_SET } from './generic/images.js';
import { tabStored } from './core/storage.js';

/** The release build of the Android app; a debug build is not offered the hand-over. */
const APP_PACKAGE = 'ch.brickinventoryapp';
const TOKEN_KEY = 'bim_share_token';
const PAGE_SIZE = 60;
const VIEWS = ['sets', 'parts', 'minifigs', 'wanted', 'finances'];

/** The list key of each view's response. */
const ROWS = { sets: 'sets', parts: 'parts', minifigs: 'figs', wanted: 'items', finances: 'sets' };

/** @type {{ token: string | null, fp: string | null, web: boolean, share: any, view: string, page: number, search: string, timer: number, rows: any[] }} */
const state = { token: null, fp: null, web: false, share: null, view: '', page: 1, search: '', timer: 0, rows: [] };

/** The fragment once, then out of the address bar: a screenshot or a shared screen shows no token. */
function readFragment() {
  const p = new URLSearchParams(location.hash.slice(1));
  const token = p.get('t');
  state.fp = p.get('fp');
  state.web = p.get('web') === '1';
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
 * its query. Without the app the browser returns to this page with `web=1` (docs/sharing.md).
 */
function appIntent() {
  const fp = state.fp ? `&fp=${encodeURIComponent(state.fp)}` : '';
  const token = encodeURIComponent(state.token ?? '');
  const fallback = `${location.origin}/share#t=${token}${fp}&web=1`;
  return (
    `intent://share/${location.host}?t=${token}${fp}#Intent;scheme=brickinventory;package=${APP_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(fallback)};end`
  );
}

function landing() {
  show('landing');
  const android = /Android/i.test(navigator.userAgent) && !state.web;
  G('share-app').hidden = !android;
  if (android) /** @type {HTMLAnchorElement} */ (/** @type {unknown} */ (G('share-app-link'))).href = appIntent();
}

async function requestCode() {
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
  const r = await call('POST', '/share/confirm', { token: state.token, code, client: 'web' });
  if (r.status === 410) return ended(r);
  if (!r.success) return message('share-error', r.error || tRaw('share.failed'));
  tabStored.remove(TOKEN_KEY);
  viewer(r.share);
}

/** @param {any} share */
function viewer(share) {
  state.share = share;
  show('viewer');
  G('share-banner-text').textContent = tRaw('share.banner', { name: share.owner_name });
  G('share-until').textContent = tRaw('share.until', { date: fmtDate(share.expires_at) });
  const views = VIEWS.filter(v => share.views.includes(v));
  setHtml(
    G('share-tabs'),
    joinHtml(
      views.map(
        v =>
          html`<button type="button" class="share-tab" role="tab" data-view="${v}" aria-selected="false">${t(`share.view.${v}`)}</button>`,
      ),
    ),
  );
  G('share-tabs').setAttribute('role', 'tablist');
  open(views[0] ?? '');
}

/** @param {string} view */
function open(view) {
  state.view = view;
  state.page = 1;
  G('share-search').value = '';
  state.search = '';
  for (const b of document.querySelectorAll('.share-tab'))
    b.setAttribute('aria-selected', String(/** @type {HTMLElement} */ (b).dataset.view === view));
  G('share-tools').hidden = view === 'finances';
  load(false);
}

/** @param {boolean} more */
async function load(more) {
  const view = state.view;
  if (!view) return;
  const q = new URLSearchParams({ page: String(state.page), page_size: String(PAGE_SIZE) });
  if (state.search) q.set('search', state.search);
  const r = await call('GET', `/share/${view}?${q}`);
  if (view !== state.view) return;
  if (r.status === 401 || r.status === 410) return ended(r);
  if (!r.success) {
    setHtml(G('share-content'), html`<p class="share-empty">${r.error || tRaw('share.failed')}</p>`);
    return;
  }
  const key = ROWS[/** @type {keyof typeof ROWS} */ (view)];
  state.rows = more ? [...state.rows, ...r[key]] : r[key];
  setHtml(G('share-content'), render(view, { ...r, [key]: state.rows }));
  const shown = state.page * PAGE_SIZE;
  G('share-more').hidden = view === 'finances' || shown >= Number(r.total || 0);
}

/** @param {string | null} src */
const picture = src =>
  html`<img src="${imgUrl(src || PLACEHOLDER_SET, true) || PLACEHOLDER_SET}" alt="" loading="lazy">`;

/** @param {any[]} rows @param {(r: any) => import('./core/escaping.js').SafeHtml} card */
function grid(rows, card) {
  if (!rows.length) return html`<p class="share-empty">${t('share.empty')}</p>`;
  return html`<ul class="share-grid">${rows.map(r => html`<li class="share-card">${card(r)}</li>`)}</ul>`;
}

/** @param {string} view @param {any} r */
function render(view, r) {
  if (view === 'sets')
    return grid(
      r.sets,
      s => html`${picture(s.image)}<span class="share-num">${s.set_number}</span>
        <span class="share-name">${s.name || s.set_number}</span>
        <span class="share-meta">${[s.year, s.theme].filter(Boolean).join(' · ')}</span>
        <span class="share-meta">${t('share.quantity', { n: s.quantity })}${s.pieces ? html` · ${t('share.pieces', { n: s.pieces })}` : html``}</span>`,
    );
  if (view === 'parts')
    return grid(
      r.parts,
      p => html`${picture(p.image)}<span class="share-num">${p.part_number}</span>
        <span class="share-name">${p.part_name || p.part_number}</span>
        <span class="share-meta"><span class="share-swatch" data-color-hex="${swatch(p.color_hex)}"></span> ${p.color_name || ''}</span>
        <span class="share-meta">${t('share.quantity', { n: p.quantity })}</span>`,
    );
  if (view === 'minifigs')
    return grid(
      r.figs,
      f => html`${picture(f.image)}<span class="share-num">${f.fig_number}</span>
        <span class="share-name">${f.fig_name || f.fig_number}</span>
        <span class="share-meta">${t('share.quantity', { n: f.quantity })}</span>`,
    );
  if (view === 'wanted')
    return grid(
      r.items,
      w => html`${picture(w.image)}<span class="share-num">${w.set_number}</span>
        <span class="share-name">${w.name || w.set_number}</span>
        <span class="share-meta">${w.condition === 'U' ? t('share.used') : t('share.new')}</span>
        <span class="share-meta">${t('share.market_price')}: ${fmtMoney(w.market_price, r.currency)}</span>`,
    );
  return finances(r);
}

/** Market values always; cost basis and purchase prices only where the owner shows them (the server sends null). */
function finances(/** @type {any} */ r) {
  const cur = r.currency;
  const prices = !!state.share?.show_purchase_prices;
  const figure = (/** @type {string} */ key, /** @type {unknown} */ v) =>
    html`<div class="share-figure"><dt>${t(key)}</dt><dd>${fmtMoney(/** @type {number} */ (v), cur)}</dd></div>`;
  const figures = html`<dl class="share-figures">${figure('share.market_value', r.market_value)}${
    prices ? html`${figure('share.cost_basis', r.cost_basis)}${figure('share.pnl', r.pnl_amount)}` : html``
  }</dl>`;
  const rows = r.sets.map(
    (/** @type {any} */ s) => html`<tr><td>${s.set_number}</td><td class="share-hide-phone">${s.name || ''}</td>
      <td class="share-amount">${s.quantity}</td><td class="share-amount">${fmtMoney(s.market_price, cur)}</td>
      <td class="share-amount">${fmtMoney(s.value_total, cur)}</td>${
        prices ? html`<td class="share-amount">${fmtMoney(s.purchase_price, cur)}</td>` : html``
      }</tr>`,
  );
  const table = r.sets.length
    ? html`<table class="share-table"><thead><tr><th>${t('share.set')}</th><th class="share-hide-phone">${t('share.name')}</th>
        <th class="share-amount">${t('share.qty')}</th><th class="share-amount">${t('share.market_price')}</th>
        <th class="share-amount">${t('share.value')}</th>${prices ? html`<th class="share-amount">${t('share.purchase_price')}</th>` : html``}</tr></thead>
        <tbody>${rows}</tbody></table>`
    : html`<p class="share-empty">${t('share.empty')}</p>`;
  return html`${figures}${chart(r.history)}${table}`;
}

/** The value curve as a plain line; the server already chose the points. @param {{ value: number }[]} points */
function chart(points) {
  if (!points || points.length < 2) return html``;
  const values = points.map(p => p.value);
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  const xy = points
    .map((p, i) => `${((i / (points.length - 1)) * 100).toFixed(2)},${(38 - ((p.value - lo) / span) * 36).toFixed(2)}`)
    .join(' ');
  return html`<svg class="share-chart" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="${tRaw('share.history')}"><polyline points="${xy}" vector-effect="non-scaling-stroke"/></svg>`;
}

async function logout() {
  await call('POST', '/share/logout', {});
  tabStored.remove(TOKEN_KEY);
  G('share-ended-text').textContent = tRaw('share.logged_out');
  show('ended');
}

/** The catalog writes colours with or without `#`; styles.js takes only `#RRGGBB`. @param {string | null} hex */
function swatch(hex) {
  const v = String(hex || '').replace('#', '');
  return /^[0-9A-Fa-f]{6}$/.test(v) ? `#${v}` : 'var(--bdr)';
}

function bind() {
  G('share-request').addEventListener('click', requestCode);
  G('share-again').addEventListener('click', requestCode);
  G('share-code-form').addEventListener('submit', confirmCode);
  G('share-logout').addEventListener('click', logout);
  G('share-tabs').addEventListener('click', e => {
    const b = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('.share-tab') : null);
    if (b?.dataset.view) open(b.dataset.view);
  });
  G('share-more').addEventListener('click', () => {
    state.page += 1;
    load(true);
  });
  G('share-search').addEventListener('input', () => {
    clearTimeout(state.timer);
    state.timer = window.setTimeout(() => {
      state.search = G('share-search').value.trim();
      state.page = 1;
      load(false);
    }, 300);
  });
  // A broken image shows the placeholder instead of the browser's icon.
  G('share-content').addEventListener(
    'error',
    e => {
      const img = e.target;
      if (img instanceof HTMLImageElement && !img.src.endsWith(PLACEHOLDER_SET)) img.src = PLACEHOLDER_SET;
    },
    true,
  );
  const lang = G('share-lang');
  lang.value = LANG;
  lang.addEventListener('change', () => {
    applyLang(lang.value, false);
    if (state.share) viewer(state.share);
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
  const r = await call('GET', '/share/info');
  if (r.success) return viewer(r.share);
  if (r.status === 410) return ended(r);
  if (!state.token) return ended({});
  landing();
}

start();
