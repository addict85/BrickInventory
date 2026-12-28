// The minifigures tab: figures from sets and manually captured figures (helpers in manual-items.js).
import { loadGuard } from '../../core/load-guard.js';
import { subscribe } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { reportHits, byId, resetButton, ico, setHtml, atPhoneSwitch } from '../../generic/dom.js';
import { fmtN } from '../../generic/format.js';
import { addScopeParam, scopeQuery } from '../../components/account-filter.js';
import { accountCurrency } from '../../core/state.js';
import { registerView } from '../../core/view-hooks.js';
import {
  deleteManualFig,
  manualMinifigs,
  manualQuery,
  setManualMinifigs,
  tablesView,
} from '../../components/manual-items.js';
import { figCard } from '../../components/fig-cards.js';
import { windowRows } from '../../components/windowed-rows.js';
import { showListPosition } from '../../components/list-position.js';
import { viewState } from '../../core/view-state.js';
import { listPager } from '../../components/list-pager.js';
import { mountView } from '../../generic/templates.js';
import minifigsTemplate from '../../../../views/minifigs/minifigs.html';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
import { drawManualList } from '../../components/manual-list-window.js';
import { figRow } from './fig-row.js';
import { manualFigTile } from './manual-fig-tile.js';

mountView(minifigsTemplate);

const minifigsState = viewState(() => ({
  /**
   * @typedef {import('../../../../frontend-types/contract').GET_api_v2_minifigs['figs'][number]} Minifig
   */
  /** @type {Minifig[]} */
  allFigsCache: [],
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

/** Adds the tab's filter to a page's parameters. @param {URLSearchParams} p */
function figParams(p) {
  // Fixed 'set': manually captured figures have a section of their own at the top. The exclusion belongs on the server
  // — filtered on the client a whole page could drop out and the list would seem empty.
  p.set('source', 'set');
  const q = byId('fig-search')?.value?.trim();
  if (q) p.set('search', q);
  addScopeParam(p, 'minifigs');
  return p.toString();
}
/** @param {URLSearchParams} page @param {AbortSignal} signal */
const requestFigs = (page, signal) => api('GET', `/v2/minifigs?${figParams(page)}`, null, { signal });

const figsPager = listPager({
  view: 'minifigs',
  list: 'figs-list',
  end: 'figs-sentinel',
  size: FIG_PAGE_SIZE,
  guard: minifigsGuard,
  request: requestFigs,
  entries: d => d.figs ?? [],
  arrived: d => {
    minifigsState.allFigsCache = minifigsState.allFigsCache.concat(d.figs ?? []);
    appendFigs();
  },
});

/** The whole tab: figures from sets, the captured ones above them, and the metrics. */
async function loadMinifigs() {
  minifigsGuard.start();
  minifigsState.stale = false;
  figsPager.reset();
  // First load or an old error state: card placeholders instead of an empty area (as in the collection).
  // They stand above both lists and go with their arrival: in the lower list the upper one pushed them down.
  const list = byId('figs-list');
  const loading = byId('figs-loading');
  // After an error they take its place: captured figures already on screen above it stay where they are.
  if (list.querySelector('.error-state')) frameLoading(list, { kind: 'tiles', count: 8 });
  if (!list.children.length && minifigsState.manualMinifigsEmpty !== false)
    frameLoading(loading, { kind: 'tiles', count: 8 });
  // Both lists are drawn at once: the captured figures stand above, and arriving later they pushed the
  // tiles already read down by their own height.
  const both = await minifigsGuard.whenCurrent(
    Promise.all([
      requestFigs(figsPager.nextPage(), minifigsGuard.signal()),
      api('GET', `/v2/minifigs/manual${manualQuery('minifigs', 'fig-search')}`, null, {
        signal: minifigsGuard.signal(),
      }),
    ]),
  );
  if (both === undefined) return;
  const [d, manual] = both;
  loading.replaceChildren();
  if (manual.success) {
    setManualMinifigs(manual.figs || []);
    renderManualFigsTable();
  }
  if (frameFailed(byId('figs-list'), d, { again: 'loadMinifigs', keep: minifigsState.allFigsCache.length > 0 })) return;
  minifigsState.allFigsCache = d.figs || [];
  figsPager.took(d);
  figsPager.watch();
  renderFigs(minifigsState.allFigsCache);
  await loadFigMetrics();
}

/** The metrics with the tab's filter: in the household they would otherwise count only the own figures
 * above a list of all accounts. */
async function loadFigMetrics() {
  const s = await api('GET', `/v2/minifigs/stats${scopeQuery('minifigs')}`);
  if (s.success) {
    byId('mf-unique').textContent = String(s.stats.types);
    byId('mf-total').textContent = String(s.stats.total_quantity);
  }
  const v = await api('GET', `/v2/finance/minifigs-valuation${scopeQuery('minifigs')}`);
  if (v.success && v.value_total > 0) {
    byId('mf-val').textContent = fmtN(v.value_total, v.currency || accountCurrency);
  } else if (byId('mf-val')) {
    byId('mf-val').textContent = '—';
  }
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
      showListPosition(
        'figs-position',
        first,
        last,
        Math.max(figsPager.state.total, minifigsState.allFigsCache.length),
      );
    },
  });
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
  loadMinifigs();
}

function renderManualFigsTable() {
  const el = byId('manual-figs-list');
  if (!el) return;
  minifigsState.manualMinifigsEmpty = !manualMinifigs().length;
  reconcileMinifigsEmpty();
  drawManualList(el, manualMinifigs(), { kind: 'fig', table: tablesView('figs-view'), tile: manualFigTile });
}

// A hidden tab only notes the change and loads afresh with its next opening.
subscribe('stockChanged', () => {
  if (!byId('tab-minifigs')?.classList.contains('active')) {
    minifigsState.stale = true;
    return;
  }
  loadMinifigs();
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
  filterFigs: loadMinifigs,
});

registerView('minifigs', {
  open: openMinifigs,
  reset: resetMinifigsFilter,
  reload: loadMinifigs,
});

// A capture, a change or a deletion elsewhere (item detail, wanted XML): both lists anew.
subscribe('figsChanged', () => loadMinifigs());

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
