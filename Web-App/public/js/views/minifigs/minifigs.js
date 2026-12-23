// The minifigures tab: figures from sets and manually captured figures (helpers in manual-items.js).
import { loadGuard } from '../../core/load-guard.js';
import { subscribe } from '../../core/events.js';
import { genuine, registerActions } from '../../core/registry.js';
import { condBadges, ownerBadges, tileName, tileOpen } from '../../components/components.js';
import { t, tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import { reportHits, byId, TRASH_ICON_SVG, resetButton, ico, setHtml, atPhoneSwitch } from '../../generic/dom.js';
import { fmtN } from '../../generic/format.js';
import { addScopeParam, scopeQuery } from '../../components/account-filter.js';
import { accountCurrency } from '../../core/state.js';
import { registerView } from '../../core/view-hooks.js';
import {
  deleteManualFig,
  manualMinifigs,
  manualQuery,
  manualTable,
  setManualMinifigs,
  tablesView,
} from '../../components/manual-items.js';
import { figCard } from '../../components/fig-cards.js';
import { windowRows } from '../../components/windowed-rows.js';
import { showListPosition } from '../../components/list-position.js';
import { viewState } from '../../core/view-state.js';
import { isGuest } from '../../core/share-mode.js';
import { mountView } from '../../generic/templates.js';
import minifigsTemplate from '../../../../views/minifigs/minifigs.html';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
import { figRow } from './fig-row.js';

mountView(minifigsTemplate);

const minifigsState = viewState(() => ({
  /**
   * @typedef {import('../../../../frontend-types/contract').GET_api_v2_minifigs['figs'][number]} Minifig
   */
  /** @type {Minifig[]} */
  allFigsCache: [],
  page: 1,
  /** The next page's cursor: '' before the first, null after the last; a guest pages by number. @type {string | null} */
  cursor: /** @type {string | null} */ (''),
  done: false,
  loadingMore: false,
  total: 0,
  /** @type {boolean | null} */
  setMinifigsEmpty: null, // null: not loaded yet
  /** @type {boolean | null} */
  manualMinifigsEmpty: null,
  /** The drawn part of the list (components/windowed-rows.js). @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
  /** The first entry in view, kept while scrolling: a reopened tab returns there. */
  anchor: 0,
  /** The stock changed while the tab was hidden: its next opening loads afresh instead of keeping the list. */
  stale: true,
}));
/** The most recently loaded figures from sets (read only). */
function allMinifigs() {
  return minifigsState.allFigsCache;
}

// Search and source filter go to the server: on the client they would only search the loaded page.
const FIG_PAGE_SIZE = 60;
const minifigsGuard = loadGuard();

/** After the server's cursor, or a share's guest by page number. @param {number} page */
function figParams(page) {
  const p = new URLSearchParams();
  if (isGuest()) p.set('page', String(page));
  else p.set('cursor', page === 1 ? '' : (minifigsState.cursor ?? ''));
  p.set('page_size', String(FIG_PAGE_SIZE));
  // Fixed 'set': manually captured figures have a section of their own at the top. The exclusion belongs on the server
  // — filtered on the client a whole page could drop out and the list would seem empty.
  p.set('source', 'set');
  const q = byId('fig-search')?.value?.trim();
  if (q) p.set('search', q);
  addScopeParam(p, 'minifigs');
  return p.toString();
}

async function loadMinifigsMore() {
  if (minifigsState.loadingMore || minifigsState.done) return;
  minifigsState.loadingMore = true;
  const gen = minifigsGuard.current();
  try {
    const d = await api('GET', `/v2/minifigs?${figParams(minifigsState.page + 1)}`);
    if (!minifigsGuard.isCurrent(gen)) return;
    const batch = d.figs || [];
    if (!batch.length) {
      minifigsState.done = true;
      return;
    }
    minifigsState.page++;
    minifigsState.allFigsCache = minifigsState.allFigsCache.concat(batch);
    pageArrived(d);
    appendFigs();
  } catch (_) {
    /* silent — the sentinel tries again on the next scroll */
  } finally {
    if (minifigsGuard.isCurrent(gen)) minifigsState.loadingMore = false;
  }
}

/** Done after the last cursor page; a guest's numbered pages end when everything is there.
 * @param {unknown} d the page's answer */
function pageArrived(d) {
  if (isGuest()) {
    if (minifigsState.allFigsCache.length >= (minifigsState.total || 0)) minifigsState.done = true;
    return;
  }
  minifigsState.cursor = /** @type {{ next_cursor?: string | null }} */ (d).next_cursor ?? null;
  if (minifigsState.cursor === null) minifigsState.done = true;
}

function maybeLoadMoreFigs() {
  if (!byId('tab-minifigs')?.classList.contains('active')) return;
  loadMinifigsMore();
}

function bindFigsSentinel() {
  const sent = byId('figs-sentinel');
  if (!sent || sent._bound) return;
  sent._bound = true;
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(
      es => {
        if (es.some(e => e.isIntersecting)) maybeLoadMoreFigs();
      },
      { rootMargin: '600px' },
    ).observe(sent);
  } else {
    window.addEventListener(
      'scroll',
      () => {
        if (sent.getBoundingClientRect().top < window.innerHeight + 600) maybeLoadMoreFigs();
      },
      { passive: true },
    );
  }
}

async function loadMinifigs() {
  minifigsGuard.start();
  minifigsState.stale = false;
  minifigsState.page = 1;
  minifigsState.done = false;
  minifigsState.loadingMore = false;
  // First load or an old error state: card placeholders instead of an empty area (as in the collection).
  const list = byId('figs-list');
  if (list && (!list.children.length || list.querySelector('.error-state')))
    frameLoading(list, { kind: 'tiles', count: 8 });
  const d = await minifigsGuard.whenCurrent(
    api('GET', `/v2/minifigs?${figParams(1)}`, null, { signal: minifigsGuard.signal() }),
  );
  if (d === undefined) return;
  if (frameFailed(byId('figs-list'), d, { again: 'loadMinifigs', keep: minifigsState.allFigsCache.length > 0 })) return;
  minifigsState.allFigsCache = d.figs || [];
  minifigsState.total = d.total ?? minifigsState.allFigsCache.length;
  pageArrived(d);
  bindFigsSentinel();
  requestAnimationFrame(maybeLoadMoreFigs);
  renderFigs(minifigsState.allFigsCache);
  loadManualFigsTable();

  // Metrics with the tab's filter: otherwise the tile in the household would show the own numbers while
  // the list below showed all accounts.
  const s = await api('GET', `/v2/minifigs/stats${scopeQuery('minifigs')}`);
  if (s.success) {
    byId('mf-unique').textContent = String(s.stats.types);
    byId('mf-total').textContent = String(s.stats.total_quantity);
  }
  // Manual valuation — with the minifigures tab's filter, so that the value matches the list above.
  const v = await api('GET', `/v2/finance/minifigs-valuation${scopeQuery('minifigs')}`);
  if (v.success && v.value_total > 0) {
    byId('mf-val').textContent = fmtN(v.value_total, v.currency || accountCurrency);
  } else if (byId('mf-val')) {
    byId('mf-val').textContent = '—';
  }
}

/**
 * The server filters search and source; here a reload happens, otherwise the filter would only search the loaded
 * page. Both lists, because the manual figures state under the same filter bar.
 */
function filterFigs() {
  loadMinifigs();
  loadManualFigsTable();
}

/**
 * A page loaded later joins the window instead of rebuilding the list: replacing via innerHTML aborted
 * the running image requests, and tiles whose image never got past one round stayed empty.
 */
function appendFigs() {
  const w = minifigsState.window;
  if (w?.connected()) w.grow(minifigsState.allFigsCache.length);
  // The structure does not fit (e.g. empty state before) → rebuild once.
  else renderFigs(minifigsState.allFigsCache);
}

/**
 * Only figures from sets (source=set): manual figures have their own area with editable cards, so this
 * list has neither a source column nor a second group.
 * @param {Minifig[]} list
 */
function renderFigs(list) {
  const el = byId('figs-list');
  minifigsState.setMinifigsEmpty = !list.length;
  minifigsState.window = null;
  if (list.length && byId('fig-search')?.value.trim()) reportHits(tText('match.entries', { n: list.length }));
  reconcileMinifigsEmpty();
  if (!list.length) return;
  const table = tablesView('figs-view');
  setHtml(
    el,
    table
      ? html`<div class="tw"><table class="dt" aria-label="${tText('nav.minifigs')}">
      <thead><tr>
        <th>${tText('col.image')}</th><th>${tText('col.number')}</th><th>${tText('col.name')}</th><th>${tText('detail.qty')}</th><th>${tText('detail.created')}</th>
      </tr></thead><tbody></tbody></table></div>`
      : html`
    <div class="parts-group">
      <div class="group-hd">
        ${ico('set')}<span class="group-title">${tText('figs.group_sets')}</span>
        <span class="group-sub">${tText('parts.group_types', { n: list.length })}</span>
      </div>
      <div class="parts-grid"></div>
    </div>`,
  );
  minifigsState.window = windowRows({
    container: /** @type {HTMLElement} */ (el.querySelector(table ? 'tbody' : '.parts-grid')),
    count: list.length,
    render: (a, b) => minifigsState.allFigsCache.slice(a, b).map(table ? figRow : figCard),
    estimate: table ? 70 : 260,
    onRange: (first, last) => {
      if (!byId('tab-minifigs')?.classList.contains('active')) return;
      minifigsState.anchor = Math.max(0, first);
      showListPosition('figs-position', first, last, Math.max(minifigsState.total, minifigsState.allFigsCache.length));
    },
  });
}

async function loadManualFigsTable() {
  const d = await api('GET', `/v2/minifigs/manual${manualQuery('minifigs', 'fig-search')}`);
  if (!d.success) return;
  setManualMinifigs(d.figs || []);
  renderManualFigsTable();
}

/**
 * As for the parts (reconcilePartsEmpty in parts-filter.js): one empty state for the tab, and only if both
 * lists are empty.
 */
function reconcileMinifigsEmpty() {
  const box = byId('manual-figs-box');
  byId('tab-minifigs')?.classList.remove('collection-empty');
  if (box) box.hidden = minifigsState.manualMinifigsEmpty !== false;
  const n = manualMinifigs().length;
  if (byId('manual-figs-n')) byId('manual-figs-n').textContent = n ? tText('parts.group_types', { n }) : '';
  if (minifigsState.setMinifigsEmpty !== true) return;
  const el = byId('figs-list');
  if (minifigsState.manualMinifigsEmpty === false) {
    el.replaceChildren();
    return;
  }
  const q = byId('fig-search')?.value.trim() || '';
  byId('tab-minifigs')?.classList.toggle('collection-empty', !q);
  if (q) reportHits(tText('common.no_hits', { query: q }));
  frameEmpty(
    el,
    q
      ? { ico: 'search', title: tText('common.no_hits', { query: q }), button: resetButton('minifigs') }
      : {
          ico: 'minifig',
          title: tText('figs.empty'),
          text: tText('figs.auto_hint'),
          button: { text: tText('figs.add_title'), click: 'openCapture', arg: 'fig' },
        },
  );
}

/** Clear the search (button in the empty state). */
function resetMinifigsFilter() {
  const el = byId('fig-search');
  if (el) el.value = '';
  filterFigs();
}

function renderManualFigsTable() {
  const el = byId('manual-figs-list');
  if (!el) return;
  minifigsState.manualMinifigsEmpty = !manualMinifigs().length;
  reconcileMinifigsEmpty();
  if (!manualMinifigs().length) {
    el.replaceChildren();
    return;
  }
  if (tablesView('figs-view')) {
    setHtml(el, manualTable(manualMinifigs(), 'fig'));
    if (typeof window.__bimLabelTables === 'function') window.__bimLabelTables(el.querySelector('table'));
    return;
  }
  setHtml(
    el,
    html`<div class="man-grid">
    ${manualMinifigs().map(f => {
      const imgSrc = imgUrl(thumbUrl(f.image_local || f.image_url) || f.image_local || f.image_url || '', true);
      const img = imgSrc
        ? imageTag({ src: imgSrc, alt: '', class: 'man-tile-img', ph: 'minifig' })
        : html`<span class="image-ph man-tile-img" aria-hidden="true">${placeholderContent('minifig')}</span>`;
      // The server's weighted purchase price; unit_price is only the last single value written.
      const figPrice = f.avg_purchase_price ?? f.unit_price ?? f.purchase_price;
      const priceStr = figPrice != null ? tText('finance.per', { price: fmtN(figPrice, accountCurrency) }) : '—';
      const condBadge = condBadges(f);
      const k = tileName();
      const open = tileOpen({
        click: 'openManDetail',
        args: ['fig', f.fig_number, 0],
        k,
        label: f.fig_name || '—',
        prefix: f.fig_number,
        ...(isGuest() ? {} : { shortcut: 'Delete' }),
      });
      return html`<div class="man-tile cursor-pointer" data-click="openManDetail" data-arg="fig" data-arg2="${f.fig_number}" data-arg3="0">
        ${img}
        <div class="man-tile-num" aria-hidden="true">${f.fig_number}</div>
        <div class="man-tile-name">${open}</div>
        <div class="tile-more"${k.part(0)}>
        <div class="tag-row">
          <span class="qbadge">×${f.quantity}</span>${condBadge}${ownerBadges(f)}
        </div>
        <div class="price man-price">${priceStr}</div>
        </div>
        ${isGuest() ? '' : html`<div class="ca"><button type="button" class="delbtn" tabindex="-1" data-click="deleteManualFigStop"${genuine()} data-arg="${f.fig_number}" data-arg2="${f.user_id || ''}" data-key-hint="${tText('tile.delete_key')}" title="${t('figs.delete')}" aria-label="${tText('tile.delete_named', { name: f.fig_number })}">${TRASH_ICON_SVG}</button></div>`}
      </div>`;
    })}
  </div>`,
  );
}

// Its labels and filters are drawn by script: a hidden tab redraws in the new language when next opened
// (the open one reloads at once, view-filters.js).
subscribe('languageChanged', ({ realSwitch }) => {
  if (realSwitch && !byId('tab-minifigs')?.classList.contains('active')) minifigsState.stale = true;
});

// A hidden tab only notes the change and loads afresh with its next opening.
subscribe('stockChanged', () => {
  if (!byId('tab-minifigs')?.classList.contains('active')) {
    minifigsState.stale = true;
    return;
  }
  loadMinifigs();
  loadManualFigsTable();
});

/** Back on the tab with nothing changed: the list stays, and so does the reader's place. */
function openMinifigs() {
  const w = minifigsState.window;
  if (!minifigsState.stale && w?.connected()) {
    const at = minifigsState.anchor;
    requestAnimationFrame(() => w.scrollToEntry(at));
    return;
  }
  loadMinifigs();
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({
  loadMinifigs,
  // Only number and owner: the dispatcher appends the event, which is not an entry.
  deleteManualFig: (/** @type {string} */ n, /** @type {string} */ owner) => deleteManualFig(n, owner),
  filterFigs,
});

registerView('minifigs', {
  open: openMinifigs,
  reset: resetMinifigsFilter,
  reload: () => {
    loadMinifigs();
    loadManualFigsTable();
  },
});

// A capture, a change or a deletion elsewhere (item detail, wanted XML): both lists anew.
subscribe('figsChanged', () => {
  loadMinifigs();
  loadManualFigsTable();
});

/**
 * The figures tab's view switch applies to both lists: it sits above both, so it also switches the
 * manually recorded figures.
 */
function renderFigsAll() {
  renderFigs(allMinifigs());
  renderManualFigsTable();
}
atPhoneSwitch(() => {
  if (byId('figs-view')?.value === 'table') renderFigsAll();
});

registerActions({ renderFigsAll });
