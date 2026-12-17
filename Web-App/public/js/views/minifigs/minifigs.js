// The minifigures tab: figures from sets and manually captured figures (helpers in manual-items.js).
import { loadGuard } from '../../core/load-guard.js';
import { subscribe } from '../../core/events.js';
import { genuine, registerActions } from '../../core/registry.js';
import {
  listLoadError,
  condBadges,
  ownerBadges,
  rowsButton,
  skeletonTiles,
  tileName,
  tileOpen,
} from '../../components/components.js';
import { t, tRaw } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import {
  emptyState,
  reportHits,
  G,
  TRASH_ICON_SVG,
  resetButton,
  ico,
  setHtml,
  atPhoneSwitch,
} from '../../generic/dom.js';
import { fmtDate, fmtN } from '../../generic/format.js';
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
import { viewState } from '../../core/view-state.js';
import { isGuest } from '../../core/share-mode.js';

const minifigsState = viewState(() => ({
  /**
   * @typedef {import('../../../../frontend-types/contract').GET_api_v2_minifigs['figs'][number]} Minifig
   */
  /** @type {Minifig[]} */
  allFigsCache: [],
  page: 1,
  done: false,
  loadingMore: false,
  total: 0,
  /** @type {boolean | null} */
  setMinifigsEmpty: null, // null: not loaded yet
  /** @type {boolean | null} */
  manualMinifigsEmpty: null,
}));
/** The most recently loaded figures from sets (read only). */
function allMinifigs() {
  return minifigsState.allFigsCache;
}

// ── Infinite scroll of the minifigures ──────────────────────────────────────
// As in gallery, catalog and parts view. Search and source filter go to the server: filtering on the client over
// allFigsCache would only search the loaded page with page-wise loading.
const FIG_PAGE_SIZE = 60;
const minifigsGuard = loadGuard();

/** @param {number} page */
function figParams(page) {
  const p = new URLSearchParams();
  p.set('page', String(page));
  p.set('page_size', String(FIG_PAGE_SIZE));
  // Fixed 'set': manually captured figures have a section of their own at the top. The exclusion belongs on the server
  // — filtered on the client a whole page could drop out and the list would seem empty.
  p.set('source', 'set');
  const q = G('fig-search')?.value?.trim();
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
    if (minifigsState.allFigsCache.length >= (minifigsState.total || 0)) minifigsState.done = true;
    appendFigs(batch);
  } catch (_) {
    /* silent — the sentinel tries again on the next scroll */
  } finally {
    if (minifigsGuard.isCurrent(gen)) minifigsState.loadingMore = false;
  }
}

function maybeLoadMoreFigs() {
  if (!G('tab-minifigs')?.classList.contains('active')) return;
  loadMinifigsMore();
}

function bindFigsSentinel() {
  const sent = G('figs-sentinel');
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
  minifigsState.page = 1;
  minifigsState.done = false;
  minifigsState.loadingMore = false;
  // First load or an old error state: card placeholders instead of an empty area (as in the collection).
  const list = G('figs-list');
  if (list && (!list.children.length || list.querySelector('.error-state')))
    setHtml(list, skeletonTiles(8, tRaw('common.loading')));
  const d = await minifigsGuard.whenCurrent(api('GET', `/v2/minifigs?${figParams(1)}`));
  if (d === undefined) return;
  if (listLoadError(G('figs-list'), d, { again: 'loadMinifigs', keep: minifigsState.allFigsCache.length > 0 })) return;
  minifigsState.allFigsCache = d.figs || [];
  minifigsState.total = d.total ?? minifigsState.allFigsCache.length;
  if (minifigsState.allFigsCache.length >= minifigsState.total) minifigsState.done = true;
  bindFigsSentinel();
  requestAnimationFrame(maybeLoadMoreFigs);
  renderFigs(minifigsState.allFigsCache);
  loadManualFigsTable();

  // Metrics with the tab's filter: otherwise the tile in the household would show the own numbers while
  // the list below showed all accounts.
  const s = await api('GET', `/v2/minifigs/stats${scopeQuery('minifigs')}`);
  if (s.success) {
    G('mf-unique').textContent = String(s.stats.types);
    G('mf-total').textContent = String(s.stats.total_quantity);
  }
  // Manual valuation — with the minifigures tab's filter, so that the value matches the list above.
  const v = await api('GET', `/v2/finance/minifigs-valuation${scopeQuery('minifigs')}`);
  if (v.success && v.value_total > 0) {
    G('mf-val').textContent = fmtN(v.value_total, v.currency || accountCurrency);
  } else if (G('mf-val')) {
    G('mf-val').textContent = '—';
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
 * Appends a page loaded later instead of rebuilding the list: replacing via innerHTML aborted the
 * running image requests, and tiles whose image never got past one round stayed empty.
 */
/** @param {Minifig[]} batch */
function appendFigs(batch) {
  const el = G('figs-list');
  // Render the page detached, so that the existing list stays untouched.
  const tmp = document.createElement('div');
  renderFigs(batch, tmp);

  const tbody = el.querySelector('.dt tbody');
  const newRows = tmp.querySelectorAll('.dt tbody tr');
  if (tbody && newRows.length) {
    tbody.append(...newRows);
    return;
  }

  // Tile view: append to the last grid, otherwise adopt new groups.
  const lastGrid = [...el.querySelectorAll('.parts-grid, .man-grid, .figs-grid, .sgrid')].pop();
  const newTiles = tmp.querySelectorAll('.parts-grid > *, .man-grid > *, .figs-grid > *, .sgrid > *');
  if (lastGrid && newTiles.length) {
    lastGrid.append(...newTiles);
    return;
  }

  // The structure does not fit (e.g. empty state before) → rebuild once.
  renderFigs(minifigsState.allFigsCache);
}

/**
 * @param {(Minifig | ManualMinifig)[]} list
 * @param {HTMLElement} [target] target container. Default is #figs-list.
 *        If another one is passed, a page can be rendered detached and
 *        appended afterwards — see appendFigs().
 */
function renderFigs(list, target) {
  const el = target || G('figs-list');
  if (!target) minifigsState.setMinifigsEmpty = !list.length;
  if (!target && list.length && G('fig-search')?.value.trim()) reportHits(tRaw('match.entries', { n: list.length }));
  if (!list.length) {
    if (target) el.replaceChildren();
    else reconcileMinifigsEmpty();
    return;
  }
  if (!target) reconcileMinifigsEmpty();

  if (tablesView('figs-view')) {
    // Without "source" and trash: this list only loads source=set, both columns would be the same or empty
    // in every row. Manual figures have their own area with editable cards.
    setHtml(
      el,
      html`<div class="tw"><table class="dt" aria-label="${tRaw('nav.minifigs')}">
      <thead><tr>
        <th>${tRaw('col.image')}</th><th>${tRaw('col.number')}</th><th>${tRaw('col.name')}</th><th>${tRaw('detail.qty')}</th><th>${tRaw('detail.created')}</th>
      </tr></thead>
      <tbody>${list.map(f => {
        const imgSrc = imgUrl(thumbUrl(f.image_local || f.image_url) || f.image_local || f.image_url || '', true);
        const dateVal = /** @type {string | null} */ (f.set_added_at || null);
        const captured = dateVal ? fmtDate(dateVal) : '—';
        // Clickable like the tile: the same detail dialog in both views.
        return html`<tr class="cursor-pointer" data-click="${f.source === 'manual' ? 'openManDetail' : 'openSetItemDetail'}" data-arg="fig" data-arg2="${f.fig_number}" data-arg3="0">
          <td>${imgSrc ? imageTag({ src: imgSrc, alt: '', class: 'image-small', ph: 'minifig' }) : html`<span class="image-ph image-small" aria-hidden="true">${placeholderContent('minifig')}</span>`}</td>
          <td>${rowsButton(
            {
              click: f.source === 'manual' ? 'openManDetail' : 'openSetItemDetail',
              arg: 'fig',
              arg2: f.fig_number,
              arg3: 0,
            },
            html`<span class="item-number-small">${f.fig_number}</span>`,
            tRaw('row.open', { name: f.fig_name || f.fig_number, nr: f.fig_number }),
          )}</td>
          <td class="max-200">${f.fig_name || '—'}</td>
          <td><span class="item-number">${f.total_quantity || f.quantity}</span></td>
          <td class="text-small">${captured}</td>
        </tr>`;
      })}</tbody></table></div>`,
    );
    return;
  }

  // Grid view: group by source (Set / Manual)
  /** @type {Record<string, (Minifig | ManualMinifig)[]>} */
  const groups = {};
  for (const f of list) {
    const key = f.source === 'manual' ? tRaw('figs.group_manual') : tRaw('figs.group_sets');
    if (!groups[key]) groups[key] = [];
    groups[key].push(f);
  }
  setHtml(
    el,
    Object.entries(groups).map(
      ([label, figs]) => html`
    <div class="parts-group">
      <div class="group-hd">
        ${ico('set')}<span class="group-title">${label}</span>
        <span class="group-sub">${tRaw('parts.group_types', { n: figs.length })}</span>
      </div>
      <div class="parts-grid">
        ${figs.map(figCard)}
      </div>
    </div>`,
    ),
  );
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
  const box = G('manual-figs-box');
  G('tab-minifigs')?.classList.remove('collection-empty');
  if (box) box.hidden = minifigsState.manualMinifigsEmpty !== false;
  const n = manualMinifigs().length;
  if (G('manual-figs-n')) G('manual-figs-n').textContent = n ? tRaw('parts.group_types', { n }) : '';
  if (minifigsState.setMinifigsEmpty !== true) return;
  const el = G('figs-list');
  if (minifigsState.manualMinifigsEmpty === false) {
    el.replaceChildren();
    return;
  }
  const q = G('fig-search')?.value.trim() || '';
  G('tab-minifigs')?.classList.toggle('collection-empty', !q);
  if (q) reportHits(tRaw('common.no_hits', { query: q }));
  setHtml(
    el,
    q
      ? emptyState({
          ico: 'search',
          title: tRaw('common.no_hits', { query: q }),
          button: resetButton('minifigs'),
        })
      : emptyState({
          ico: 'minifig',
          title: tRaw('figs.empty'),
          text: tRaw('figs.auto_hint'),
          button: { text: tRaw('figs.add_title'), click: 'openCapture', arg: 'fig' },
        }),
  );
}

/** Clear the search (button in the empty state). */
function resetMinifigsFilter() {
  const el = G('fig-search');
  if (el) el.value = '';
  filterFigs();
}

function renderManualFigsTable() {
  const el = G('manual-figs-list');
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
      // Quantity-weighted purchase price over the acquisitions (the server computes it). unit_price is the most recently
      // written single value of the master row — with two acquisitions at different prices it was
      // wrong.
      const figPrice = f.avg_purchase_price ?? f.unit_price ?? f.purchase_price;
      const priceStr = figPrice != null ? tRaw('finance.per', { price: fmtN(figPrice, accountCurrency) }) : '—';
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
        <div class="tile-more"${k.teil(0)}>
        <div class="tag-row">
          <span class="qbadge">×${f.quantity}</span>${condBadge}${ownerBadges(f)}
        </div>
        <div class="price man-price">${priceStr}</div>
        </div>
        ${isGuest() ? '' : html`<div class="ca"><button type="button" class="delbtn" tabindex="-1" data-click="deleteManualFigStop"${genuine()} data-arg="${f.fig_number}" data-arg2="${f.user_id || ''}" data-key-hint="${tRaw('tile.delete_key')}" title="${t('figs.delete')}" aria-label="${tRaw('tile.delete_named', { name: f.fig_number })}">${TRASH_ICON_SVG}</button></div>`}
      </div>`;
    })}
  </div>`,
  );
}

subscribe('stockChanged', () => {
  loadMinifigs();
  loadManualFigsTable();
});

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({
  loadMinifigs,
  // Only number and owner: the dispatcher appends the event, which is not an entry.
  deleteManualFig: (/** @type {string} */ n, /** @type {string} */ owner) => deleteManualFig(n, owner),
  filterFigs,
});

registerView('minifigs', {
  open: loadMinifigs,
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
  if (G('figs-view')?.value === 'table') renderFigsAll();
});

registerActions({ renderFigsAll });
