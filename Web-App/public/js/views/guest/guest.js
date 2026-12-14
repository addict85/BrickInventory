// The guest's view of a read-only share (share.html): the app's bar, tiles, dialogs and charts over the
// guest API (/v2/share/…), and not one control that writes. share-main.js loads this chunk once the
// share is open, so the code page stays small.
import { t, tRaw } from '../../../i18n.js';
import { html, joinHtml } from '../../core/escaping.js';
import { registerActions, resolveAction } from '../../core/registry.js';
import { setAccountCurrency } from '../../core/state.js';
import { G, ico, insertHtml, setHtml } from '../../generic/dom.js';
import { fmtDate, fmtMoney, fmtN } from '../../generic/format.js';
import { watchImages } from '../../generic/image-events.js';
import { filterButton, toggleFilter } from '../../generic/filter-toggle.js';
import '../../generic/dialogs.js';
import '../../generic/lightbox.js';
import { charts, closeGuestDialog, guestState, imageFields } from './guest-state.js';
import './guest-dialogs.js';
import { readOnlyCard } from '../../components/set-cards.js';
import { figCard } from '../../components/fig-cards.js';
import { partsCard } from '../../components/parts-cards.js';
import { pnlBadge } from '../../components/components.js';

const PAGE_SIZE = 60;
const VIEWS = ['sets', 'parts', 'minifigs', 'wanted', 'finances'];
/** The app's words and icons for each place in the bar. */
const LABEL = {
  sets: 'header.sets',
  parts: 'nav.parts',
  minifigs: 'nav.minifigs',
  wanted: 'nav.wanted',
  finances: 'nav.finance',
};
const ICON = { sets: 'set', parts: 'part', minifigs: 'minifig', wanted: 'wanted', finances: 'finances' };
const SEARCH = { sets: 'gallery.search', parts: 'parts.search', minifigs: 'figs.search', wanted: 'wanted.search' };
/** The list key of each view's response. */
const ROWS = { sets: 'sets', parts: 'parts', minifigs: 'figs', wanted: 'items', finances: 'sets' };
/** What the server sorts for a guest (src/shares/views.ts); by price is left out. */
const SORTS = [
  'added_desc',
  'added_asc',
  'name_asc',
  'name_desc',
  'num_asc',
  'num_desc',
  'year_desc',
  'year_asc',
  'qty_desc',
  'qty_asc',
];
const SORT_LABEL = /** @type {Record<string, string>} */ ({
  added_desc: 'gallery.sort.added',
  added_asc: 'gallery.sort.oldest',
  name_asc: 'gallery.sort.name',
  name_desc: 'gallery.sort.name_desc',
  num_asc: 'gallery.sort.number',
  num_desc: 'gallery.sort.num_desc',
  year_desc: 'gallery.sort.year',
  year_asc: 'gallery.sort.year_asc',
  qty_desc: 'gallery.sort.qty_desc',
  qty_asc: 'gallery.sort.qty_asc',
});

/** The guest's set as the app's tile reads it: the market price or nothing, never the purchase price as one.
 * @param {any} s */
function asTile(s) {
  return {
    ...s,
    ...imageFields(s.image),
    tile_price: s.market_price ?? null,
    tile_source: s.market_price != null ? 'market' : null,
    tile_pnl_pct: s.pnl_percent ?? null,
    avg_purchase_price: s.purchase_price ?? null,
    instructions: [],
  };
}

/** @param {string} view */
function tabsMarkup(view) {
  const views = VIEWS.filter(v => guestState.share.views.includes(v));
  return joinHtml(
    views.map(
      v =>
        html`<a class="ntab${v === view ? ' active' : ''}" href="#/${v}" data-view="${v}"${v === view ? html` aria-current="page"` : ''}>${ico(ICON[/** @type {keyof typeof ICON} */ (v)])} <span class="tab-label">${t(LABEL[/** @type {keyof typeof LABEL} */ (v)])}</span></a>`,
    ),
  );
}

/** The page head of a view: its title and, for lists, search and (for sets) theme and sorting. */
function viewHead() {
  const v = guestState.view;
  const title = html`<div class="ph"><div><h2 class="ptitle share-view-title">${ico(ICON[/** @type {keyof typeof ICON} */ (v)])} ${t(LABEL[/** @type {keyof typeof LABEL} */ (v)])}</h2></div></div>`;
  if (v === 'finances') return title;
  const placeholder = tRaw(SEARCH[/** @type {keyof typeof SEARCH} */ (v)]);
  const sets =
    v === 'sets'
      ? html`<select class="w-auto" id="guest-theme" aria-label="${tRaw('gallery.theme_label')}"><option value="">${tRaw('gallery.filter.all')}</option>${guestState.themes.map(th => html`<option value="${th}"${th === guestState.theme ? ' selected' : ''}>${th}</option>`)}</select>
        <select class="w-auto" id="guest-sort" aria-label="${tRaw('gallery.sort_label')}">${SORTS.map(k => html`<option value="${k}"${k === guestState.sort ? ' selected' : ''}>${tRaw(SORT_LABEL[k] ?? k)}</option>`)}</select>`
      : '';
  // On the phone mobile.css folds the select fields away; the app's button opens them again.
  return html`${title}<div class="filter-bar filter-row">
    ${v === 'sets' ? filterButton() : ''}<input type="search" class="si search-field" id="guest-search" value="${guestState.search}" placeholder="${placeholder}" aria-label="${placeholder}">
    ${sets}</div>`;
}

/** The view's tiles: the app's set tile for sets and the wanted list, its part and figure tiles. @param {any[]} rows */
function appendMarkup(rows) {
  const v = guestState.view;
  if (v === 'sets') return joinHtml(rows.map(s => readOnlyCard(asTile(s))));
  if (v === 'wanted') return joinHtml(rows.map(w => readOnlyCard(asTile(w), 'openGuestWanted')));
  if (v === 'parts')
    return joinHtml(rows.map(p => partsCard({ ...p, ...imageFields(p.image), total_quantity: p.quantity })));
  return joinHtml(rows.map(f => figCard({ ...f, ...imageFields(f.image), source: 'set', total_quantity: f.quantity })));
}

/** The grid around the tiles, with the id styles.css gives the app's set grid. @param {any[]} rows */
function listMarkup(rows) {
  return guestState.view === 'sets' || guestState.view === 'wanted'
    ? html`<div id="gallery"><div class="sgrid">${appendMarkup(rows)}</div></div>`
    : html`<div class="parts-grid">${appendMarkup(rows)}</div>`;
}

/** @param {string} text */
function status(text) {
  G('share-status').textContent = text;
}

/** Shown or not: the count and the end of the list, or what is missing. */
function listStatus() {
  if (!guestState.rows.length)
    return status(guestState.search ? tRaw('common.no_hits', { query: guestState.search }) : tRaw('share.empty'));
  status(tRaw('share.count', { n: guestState.rows.length, total: guestState.total }));
}

/** The list query of the open view. */
function listQuery() {
  const q = new URLSearchParams({ page: String(guestState.page), page_size: String(PAGE_SIZE) });
  if (guestState.search) q.set('search', guestState.search);
  if (guestState.view === 'sets') {
    if (guestState.theme) q.set('theme', guestState.theme);
    q.set('sort', guestState.sort);
  }
  return q;
}

/** @param {boolean} more */
async function load(more) {
  const view = guestState.view;
  if (!view) return;
  const run = ++guestState.run;
  G('share-more').hidden = true;
  status(tRaw('common.loading'));
  G('guest-view').setAttribute('aria-busy', 'true');
  const r = await guestState.call('GET', `/share/${view}?${listQuery()}`);
  if (run !== guestState.run) return;
  G('guest-view').removeAttribute('aria-busy');
  if (r.status === 401 || r.status === 410) return guestState.ended(r);
  if (!r.success) return status(r.error || tRaw('share.failed'));
  if (r.currency) {
    guestState.currency = r.currency;
    setAccountCurrency(r.currency);
  }
  if (view === 'finances') return finances(r);
  guestState.total = Number(r.total || 0);
  if (Array.isArray(r.themes) && r.themes.length) guestState.themes = r.themes;
  drawRows(/** @type {any[]} */ (r[ROWS[/** @type {keyof typeof ROWS} */ (view)]] || []), more);
  listStatus();
  G('share-more').hidden = guestState.page * PAGE_SIZE >= guestState.total;
}

/** A first page replaces the grid, a further one grows it. @param {any[]} rows @param {boolean} more */
function drawRows(rows, more) {
  const list = G('guest-list');
  if (!more) {
    guestState.rows = rows;
    if (guestState.view === 'sets' && !G('guest-theme')?.querySelector('option + option') && guestState.themes.length)
      drawHead();
    setHtml(list, listMarkup(rows));
    return;
  }
  const before = list.querySelectorAll('.sc, .part-card').length;
  guestState.rows = [...guestState.rows, ...rows];
  insertHtml(
    /** @type {HTMLElement} */ (list.querySelector('.sgrid, .parts-grid') ?? list),
    'beforeend',
    appendMarkup(rows),
  );
  // The first new tile takes the focus, so a keyboard continues where the list grew.
  /** @type {HTMLElement | undefined} */ (
    list.querySelectorAll('.sc .tile-open, .part-card .tile-open')[before]
  )?.focus();
}

function drawHead() {
  setHtml(G('guest-head'), viewHead());
}

/** @param {string} view */
function open(view) {
  if (!guestState.share.views.includes(view)) return;
  guestState.view = view;
  guestState.page = 1;
  guestState.search = '';
  guestState.theme = '';
  setHtml(G('share-tabs'), tabsMarkup(view));
  setHtml(G('guest-view'), html`<div id="guest-head"></div><div id="guest-list"></div>`);
  drawHead();
  load(false);
}

/** Market value always; cost basis, gain and purchase prices only where the share shows them (the server
 * sends null otherwise). The app's figures, value curve and table. @param {any} r */
function finances(r) {
  guestState.last = r;
  const cur = r.currency;
  const prices = !!guestState.share?.show_purchase_prices;
  const pnl =
    prices && r.pnl_amount != null
      ? html`<div class="fstat"><div class="flbl">${t('finance.stat.pnl')}</div><div class="fval">${fmtN(r.pnl_amount, cur)}</div><div class="fsub">${pnlBadge(r.pnl_percent, r.cost_basis)}</div></div>`
      : '';
  const cost =
    prices && r.cost_basis != null
      ? html`<div class="fstat"><div class="flbl">${t('finance.stat.purchase')}</div><div class="fval">${fmtN(r.cost_basis, cur)}</div></div>`
      : '';
  const figures = html`<div class="fgrid fin-hero"><div class="fstat hi"><div class="flbl">${t('finance.stat.value')}</div><div class="fval" id="guest-market-value">${fmtN(r.market_value, cur)}</div></div>${pnl}${cost}</div>`;
  const chart = html`<div class="chart-card"><div class="chart-header"><h3 class="area-title no-space-bottom">${t('finance.chart.label')}</h3></div><div class="chart-wrap chart-surface" id="portfolio-chart"></div></div>`;
  const rows = r.sets.map(
    (/** @type {any} */ s) => html`<tr class="cursor-pointer" data-click="openModal" data-arg="${s.set_number}">
      <td class="fin-name"><button type="button" class="row-open" data-click="openModal" data-arg="${s.set_number}">${s.name || s.set_number}</button><span class="fin-sub">${s.set_number}${s.year ? html` · ${s.year}` : ''} · ×${s.quantity}</span></td>
      <td class="number">${fmtMoney(s.market_price, cur)}</td><td class="number">${fmtMoney(s.value_total, cur)}</td>${prices ? html`<td class="number">${fmtMoney(s.purchase_price, cur)}</td>` : ''}</tr>`,
  );
  const table = r.sets.length
    ? html`<div class="tw" tabindex="0" role="region" aria-label="${tRaw('finance.filter.sets')}"><table class="dt dt-fin" aria-label="${tRaw('finance.filter.sets')}"><thead><tr><th>${tRaw('col.name')}</th><th class="number">${tRaw('detail.market_price')}</th><th class="number">${tRaw('finance.stat.value')}</th>${prices ? html`<th class="number">${tRaw('finance.col.purchase')}</th>` : ''}</tr></thead><tbody>${rows}</tbody></table></div>`
    : '';
  setHtml(G('guest-list'), html`${figures}${chart}${table}`);
  charts().then(c => {
    const el = G('portfolio-chart');
    if (el) setHtml(el, r.chart?.enough_history ? c.portfolioChartSVG(r.chart, c.chartWidth(el), cur) : c.chartEmpty());
  });
  status(
    r.sets.length ? tRaw('share.count', { n: r.sets.length, total: r.total ?? r.sets.length }) : tRaw('share.empty'),
  );
}

/** The app's dispatcher stays in the app (it loads the app's parts); this one only finds registered
 * handlers, with the element's data-arg values. @param {MouseEvent} ev */
function clicked(ev) {
  const el =
    ev.target instanceof Element ? /** @type {HTMLElement | null} */ (ev.target.closest('[data-click]')) : null;
  if (!el) return;
  const fn = resolveAction(el.dataset.click ?? '');
  if (!fn) return;
  const args = ['data-arg', 'data-arg2', 'data-arg3'].filter(a => el.hasAttribute(a)).map(a => el.getAttribute(a));
  ev.preventDefault();
  fn.apply(el, [...args, ev]);
}

registerActions({ toggleFilter });

/** Hash routes like the app's (#/sets); a view the share lacks falls back to the first. */
function routed() {
  const v = location.hash.replace(/^#\//, '');
  const views = VIEWS.filter(x => guestState.share.views.includes(x));
  open(views.includes(v) ? v : (views[0] ?? ''));
}

function bind() {
  if (guestState.bound) return;
  guestState.bound = true;
  watchImages();
  document.addEventListener('click', clicked);
  window.addEventListener('hashchange', () => {
    if (guestState.share && /^#\//.test(location.hash)) routed();
  });
  G('share-more').addEventListener('click', () => {
    guestState.page += 1;
    load(true);
  });
  G('guest-view').addEventListener('input', e => {
    if (!(e.target instanceof HTMLInputElement) || e.target.id !== 'guest-search') return;
    const value = e.target.value.trim();
    clearTimeout(guestState.timer);
    guestState.timer = window.setTimeout(() => {
      guestState.search = value;
      guestState.page = 1;
      load(false);
    }, 300);
  });
  G('guest-view').addEventListener('change', e => {
    const el = e.target;
    if (!(el instanceof HTMLSelectElement)) return;
    if (el.id === 'guest-theme') guestState.theme = el.value;
    else if (el.id === 'guest-sort') guestState.sort = el.value;
    else return;
    guestState.page = 1;
    load(false);
  });
  // Escape and the backdrop close like in the app (dialogs.js watches the class).
  for (const id of ['set-modal', 'setitem-modal'])
    G(id).addEventListener('click', e => e.target === e.currentTarget && closeGuestDialog());
}

/**
 * Opens the shared views. `call` reaches the guest API, `ended` shows a revoked or expired share.
 * @param {any} share @param {{ call: import('./guest-state.js').Call, ended: (r: any) => void }} io
 */
export function showGuest(share, io) {
  guestState.share = share;
  guestState.call = io.call;
  guestState.ended = io.ended;
  bind();
  labels();
  G('share-tabs').hidden = false;
  routed();
}

/** Banner, title and validity in the current language. */
function labels() {
  const share = guestState.share;
  G('share-banner-text').textContent = tRaw('share.banner', { name: share.owner_name });
  G('share-until').textContent = tRaw('share.until', { date: fmtDate(share.expires_at) });
  G('share-title').textContent = tRaw('share.title', { name: share.owner_name });
}

/** After a language change: the same view, search and filter, drawn in the new words. */
export function relabel() {
  if (!guestState.share || !guestState.view) return;
  labels();
  setHtml(G('share-tabs'), tabsMarkup(guestState.view));
  if (guestState.view === 'finances' && guestState.last) {
    drawHead();
    finances(guestState.last);
    return;
  }
  drawHead();
  setHtml(G('guest-list'), listMarkup(guestState.rows));
  listStatus();
}
