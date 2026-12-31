// The collection: metrics, gallery, set CSV import and deletion; reloads on 'setsChanged' or 'stockChanged'.
import { subscribe } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { LANG, tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { loadGuard } from '../../core/load-guard.js';
import { observeLazyImages } from '../../generic/images.js';
import { reportHits, byId, setHtml, phoneWidth, atPhoneSwitch, elementById, queryOne } from '../../generic/dom.js';
import { afterSort } from '../../components/after-sort.js';
import { replaceDrawn, windowRowsInSteps } from '../../components/windowed-rows.js';
import { addScopeParam, addLocationParam, locationMode, scopeMode } from '../../components/account-filter.js';
import { householdAccounts } from '../../components/account-locations.js';
import { gallerySets } from '../../core/state.js';
import { setGallerySets } from '../../core/state-store.js';
import { listPager } from '../../components/list-pager.js';
import { COLUMNS_SORT, setsTable, tableRow } from '../../components/sets-table.js';
import { loadStats } from '../../components/metrics.js';
import { galleryEmpty, galleryNoHits, gridCard } from '../../components/set-cards.js';
import { showFirstSteps } from '../../components/first-steps.js';
import { background } from '../../generic/error-capture.js';
import { viewState } from '../../core/view-state.js';
import { stored } from '../../core/storage.js';
import { registerView } from '../../core/view-hooks.js';
import { mountView } from '../../generic/templates.js';
import galleryTemplate from '../../../../views/gallery/gallery.html';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';

mountView(galleryTemplate);

/** @typedef {import('../../core/state.js').Tile} Tile */
const collectionState = viewState(() => ({
  // Until the first answer an empty list means "not known yet", not "no sets".
  loaded: false,
  /** The drawn part of the tiles or rows (components/windowed-rows.js). @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
  /** The first page is still being drawn step by step: the end below it is only near because of that. */
  drawing: false,
}));

// A remembered choice wins; otherwise cards, as on the guest page.
const VIEW_KEY = 'bim_gallery_view';
/** @returns {'grid' | 'list'} */
function currentView() {
  const chosen = stored.get(VIEW_KEY);
  return chosen === 'list' ? 'list' : 'grid';
}
// On the phone the list keeps the tile's markup as one compact row each: a table row would be a screen high.
const asTiles = () => currentView() === 'grid' || phoneWidth();
const tileClass = () => (currentView() === 'list' ? 'sgrid set-rows' : 'sgrid');

/**
 * Takes over the condition aggregate from the server: recomputing it locally used the most recently
 * recorded entry and showed "new" for [U, N] instead of "used". Only that set's tile or row is redrawn.
 * @param {Partial<Tile> | null | undefined} agg
 */
function applySetAggregate(agg) {
  if (!agg?.set_number) return;
  // The server sums the editing account's purchases; a household view sums every account's, and the
  // one would overwrite the other ("Gekauft" for a set two accounts bought). That view asks again.
  if (scopeMode('gallery') !== 'own' && householdAccounts().length > 1) {
    if (collectionState.loaded) loadGallery({ restore: true, filterOnly: true });
    return;
  }
  const before = gallerySets;
  setGallerySets(gallerySets.map(s => (s.set_number === agg.set_number ? { ...s, ...agg } : s)));
  if (gallerySets === before) return;
  const set = gallerySets.find(s => s.set_number === agg.set_number);
  if (!set) {
    renderGallery();
    return;
  }
  // A set outside the drawn window is drawn from gallerySets once it comes near.
  const old = byId('gallery')?.querySelector(`:is(.sc, tr)[data-arg="${CSS.escape(agg.set_number)}"]`);
  if (!(old instanceof HTMLElement)) return;
  replaceDrawn(old, old.matches('.sc') ? gridCard(set) : tableRow(set));
  observeLazyImages(byId('gallery'));
}
// The server filters and sorts; searching the loaded pages only searched those.
const GAL_PAGE_SIZE = 60;
const galleryGuard = loadGuard();

// The sorts the server pages by keyset (src/sets/read.ts keysetOf): a deep page then costs as much as the
// first, and only the first one counts.
const KEYSET_SORTS = new Set(['', 'added_desc', 'added_asc', 'value_desc', 'value_asc', 'pnl_desc', 'pnl_asc']);

/** Adds the current filter and sort values to a page's parameters. @param {URLSearchParams} p */
function galleryParams(p) {
  const q = byId('gs')?.value?.trim();
  if (q) p.set('search', q);
  const th = byId('gtheme')?.value;
  if (th) p.set('theme', th);
  const so = byId('gsort')?.value;
  if (so) p.set('sort', so);
  addScopeParam(p, 'gallery');
  addLocationParam(p, 'gallery');
  return p.toString();
}

const galleryPager = listPager({
  view: 'gallery',
  list: 'gallery',
  end: 'gallery-sentinel',
  size: GAL_PAGE_SIZE,
  guard: galleryGuard,
  request: (page, signal) => api('GET', `/v2/sets?${galleryParams(page)}`, null, { signal }),
  entries: d => d.sets ?? [],
  arrived: d => {
    setGallerySets(gallerySets.concat(d.sets ?? []));
    appendGallery();
    showCount();
  },
  byCursor: () => KEYSET_SORTS.has(byId('gsort')?.value ?? ''),
  hold: () => collectionState.drawing,
});

/** A following page joins the window without rebuilding the tiles already drawn. */
function appendGallery() {
  const w = collectionState.window;
  if (w?.connected()) w.grow(gallerySets.length);
  else renderGallery(); // structure is missing (empty state)
}

/** The server names the themes: gallerySets only holds the pages loaded so far. @param {unknown} themes */
function showThemes(themes) {
  const themeEl = byId('gtheme');
  if (themeEl && Array.isArray(themes)) {
    const current = themeEl.value;
    setHtml(
      themeEl,
      html`${html`<option value="">${tText('gallery.filter.all')}</option>`}${themes.map(th => html`<option value="${th}"${th === current ? ' selected' : ''}>${th}</option>`)}`,
    );
    themeEl.value = current;
  }
  if (themeEl && !themeEl._bound) {
    themeEl._bound = true;
    themeEl.addEventListener('change', () => loadGallery({ filterOnly: true }));
  }
}

/**
 * restore=true reloads the scrolled depth in one request (capped at 500); restarting at page 1 jumped to
 * the top and nothing loaded on from there. filterOnly: search, sort, theme or storage location changed,
 * which the metrics do not depend on (they follow the account choice and the stock).
 * @param {{restore?: boolean, filterOnly?: boolean}} [opts]
 */
async function loadGallery(opts = {}) {
  showFilterNumber();
  // Remember depth and position BEFORE anything is reset.
  const depth = opts.restore ? Math.max(1, galleryPager.state.page) : 1;
  const scrollY = opts.restore ? window.scrollY : null;
  // A multiple of GAL_PAGE_SIZE, or the next page's math no longer lines up.
  const fetchSize = Math.min(depth * GAL_PAGE_SIZE, 480);
  // Placeholders only without tiles, or an empty wall flashed up.
  const gal = byId('gallery');
  const placeholders = !gallerySets.length || !gal.querySelector('.sgrid, .tw, .empty');
  const gen = galleryGuard.start();
  galleryPager.reset();
  const hadList = gallerySets.length > 0;
  const answer = galleryGuard.whenCurrent(
    api('GET', `/v2/sets?${galleryParams(galleryPager.nextPage(fetchSize))}`, null, { signal: galleryGuard.signal() }),
  );
  // The figures come first: on a phone their line can wrap to a second one and slide every card below it.
  const figures = opts.filterOnly ? null : background(loadStats(), 'collection:stats');
  if (figures) await Promise.race([figures, new Promise(r => setTimeout(r, 3000))]);
  if (placeholders && galleryGuard.isCurrent(gen))
    frameLoading(gal, { kind: 'tiles', count: 8, label: tText('gallery.loading') });
  const d = await answer;
  if (d === undefined) return;
  if (frameFailed(gal, d, { again: 'loadGallery', keep: hadList })) {
    if (hadList) renderGallery();
    return;
  }
  setGallerySets(d.sets || []);
  collectionState.loaded = true;
  galleryPager.took(d);
  galleryPager.watch();
  showThemes(d.themes);
  renderGallery();
  // Jump back only after drawing, or the short document clips the position.
  if (scrollY != null) requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: 'instant' }));
}

/** "120 of 400" under the loaded part: endless scrolling otherwise gives no idea how far the list goes. */
function showCount() {
  const el = byId('gallery-count');
  if (!el) return;
  const n = gallerySets.length;
  const total = Math.max(galleryPager.state.total, n);
  el.hidden = !n;
  el.textContent = n < total ? tText('gallery.count_partial', { shown: n, total }) : tText('gallery.count_all', { n });
}

function renderGallery() {
  // A redraw before the first answer (e.g. a language switch at startup) would mark the collection empty,
  // hide metrics and filters, and let them push the tiles down once the sets arrive.
  if (!collectionState.loaded) return;
  // The server filters and sorts (src/sets/read.ts); this only draws what is loaded.
  const q = byId('gs')?.value?.toLowerCase() || '';
  const list = gallerySets;
  const c = byId('gallery');
  // A filter without search text is a filter too, or "No sets yet" shows over a hidden collection.
  const filtered = !!(q || byId('gtheme')?.value || locationMode('gallery'));
  // Without a single set, the fields filter and sort nothing (N5).
  byId('tab-gallery')?.classList.toggle('collection-empty', !list.length && !filtered);
  if (filtered)
    reportHits(list.length ? tText('match.sets', { n: galleryPager.state.total || list.length }) : galleryNoHits(q));
  showCount();
  if (!list.length) {
    frameEmpty(c, galleryEmpty(filtered, q));
    if (!filtered) background(showFirstSteps(), 'collection:firstSteps');
    return;
  }
  const tiles = asTiles();
  setHtml(c, tiles ? html`<div class="${tileClass()}"></div>` : setsTable([]));
  const container = /** @type {HTMLElement} */ (c.querySelector(tiles ? '.sgrid' : '.dt tbody'));
  collectionState.drawing = true;
  collectionState.window = windowRowsInSteps(
    {
      container,
      count: list.length,
      render: (a, b) => gallerySets.slice(a, b).map(tiles ? gridCard : tableRow),
      estimate: tiles ? 380 : 90,
      inserted: () => observeLazyImages(container),
    },
    12,
    () => {
      collectionState.drawing = false;
      galleryPager.follow();
    },
  );
}
/** @param {string} field */
async function sortSets(field) {
  const sel = byId('gsort');
  const [first, second] = COLUMNS_SORT[field];
  sel.value = sel.value === first ? second : first;
  await loadGallery({ filterOnly: true });
  afterSort(queryOne(`#gallery [data-click="sortSets"][data-arg="${field}"]`));
}

// Add set via SSE stream
/** On a phone the filter sits behind an icon; the number says that a filter is currently active. */
function showFilterNumber() {
  const num = byId('gallery-filter-number');
  if (!num) return;
  const n = ['gtheme', 'storage-gallery'].filter(id => elementById(id, HTMLInputElement)?.value).length;
  num.textContent = n ? String(n) : '';
  num.hidden = !n;
}

atPhoneSwitch(() => {
  if (byId('gallery')?.querySelector('.sgrid, .tw, .empty.empty-state:not(.error-state)')) renderGallery();
});
/** The toggle shows the view in effect, also the phone's default before any click. */
function showViewToggle() {
  const list = currentView() === 'list';
  byId('vl').classList.toggle('active', list);
  byId('vg').classList.toggle('active', !list);
  byId('vl').setAttribute('aria-pressed', String(list));
  byId('vg').setAttribute('aria-pressed', String(!list));
}
/** @param {'grid' | 'list'} view */
function chooseGalleryView(view) {
  stored.set(VIEW_KEY, view);
  showViewToggle();
  renderGallery();
}
byId('vg').onclick = () => chooseGalleryView('grid');
byId('vl').onclick = () => chooseGalleryView('list');
showViewToggle();
atPhoneSwitch(showViewToggle);
// Debounced: every keystroke reloads and rebuilds the grid.
byId('gs').addEventListener('input', () => {
  clearTimeout(byId('gs')._t);
  byId('gs')._t = setTimeout(() => loadGallery({ filterOnly: true }), 250);
});
byId('gsort').addEventListener('change', () => loadGallery({ filterOnly: true }));

// CSV template with German column names in German (the importer reads both) and examples.
byId('btn-set-csv-template').onclick = e => {
  e.preventDefault();
  const csv =
    LANG === 'de'
      ? 'Setnummer,Anzahl,Kaufpreis,Zustand,Gekauft am\n60098-1,1,49.99,N,15.01.2024\n75192-1,2,,U,\n10497-1,1,,,\n'
      : 'set_number,quantity,purchase_price,condition,acquired_at\n60098-1,1,49.99,N,2024-01-15\n75192-1,2,,U,\n10497-1,1,,,\n';
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download = 'sets-template.csv';
  a.click();
};

// Other modules report that the inventory has changed; reloading happens here.
// loadGallery() loads the metrics along; a second loadStats() here asked for them twice per change.
subscribe('setsChanged', () => loadGallery());
subscribe('stockChanged', () => loadGallery());
subscribe('collectionLoad', o => loadGallery(o));
// The first opening arrives before this module subscribed to 'collectionLoad' (on-demand.js).
registerView('gallery', { open: () => loadGallery() });
subscribe('metricsLoad', () => loadStats());
subscribe('collectionDraw', () => renderGallery());
subscribe('setAggregate', agg => applySetAggregate(/** @type {Partial<Tile> | null | undefined} */ (agg)));

registerActions({
  loadGallery,
  renderGallery,
  sortSets,
});
