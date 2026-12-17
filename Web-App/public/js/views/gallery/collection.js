// The collection: metrics, gallery (tiles and list), set CSV import and deletion. It also
// reloads when a lower-level module emits 'setsChanged' or 'stockChanged'.
import { subscribe } from '../../core/events.js';
import { skeletonTiles, listLoadError } from '../../components/components.js';
import { registerActions } from '../../core/registry.js';
import { LANG, tRaw } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { loadGuard } from '../../core/load-guard.js';
import { observeLazyImages } from '../../generic/images.js';
import { reportHits, G, insertHtml, setHtml, phoneWidth, atPhoneSwitch } from '../../generic/dom.js';
import { addScopeParam, addLocationParam, locationMode } from '../../components/account-filter.js';
import { gallerySets } from '../../core/state.js';
import { setGallerySets } from '../../core/state-store.js';
import { COLUMNS_SORT, setsTable, tableRow } from '../../components/sets-table.js';
import { loadStats } from '../../components/metrics.js';
import { galleryEmpty, galleryNoHits, gridCard } from '../../components/set-cards.js';
import { viewState } from '../../core/view-state.js';
import { stored } from '../../core/storage.js';

/** @typedef {import('../../core/state.js').Tile} Tile */
const collectionState = viewState(() => ({
  page: 1,
  done: false,
  loadingMore: false,
  total: 0,
}));

// A remembered click on cards or list wins everywhere. Without one every width starts with cards, as the guest
// page does; the phone shows the toggle, so a large collection is one tap away from the compact rows.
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
 * recorded entry and showed "new" for [U, N] instead of "used".
 * @param {Partial<Tile> | null | undefined} agg
 */
function applySetAggregate(agg) {
  if (!agg?.set_number) return;
  const before = gallerySets;
  setGallerySets(gallerySets.map(s => (s.set_number === agg.set_number ? { ...s, ...agg } : s)));
  if (gallerySets !== before) renderGallery();
}
// ── Infinite scroll of the gallery ───────────────────────────────────────────────
// Filtering and sorting is done by the server: searching via gallerySets only searched the pages already loaded.
const GAL_PAGE_SIZE = 60;
const galleryGuard = loadGuard();

/**
 * Current filter and sort values as query parameters.
 * @param {number} page
 */
function galleryParams(page, pageSize = GAL_PAGE_SIZE) {
  const p = new URLSearchParams();
  p.set('page', String(page));
  p.set('page_size', String(pageSize));
  const q = G('gs')?.value?.trim();
  if (q) p.set('search', q);
  const th = G('gtheme')?.value;
  if (th) p.set('theme', th);
  const so = G('gsort')?.value;
  if (so) p.set('sort', so);
  addScopeParam(p, 'gallery');
  addLocationParam(p, 'gallery');
  return p.toString();
}

async function loadGalleryMore() {
  if (collectionState.loadingMore || collectionState.done) return;
  collectionState.loadingMore = true;
  const gen = galleryGuard.current();
  try {
    const d = await galleryGuard.whenCurrent(api('GET', `/v2/sets?${galleryParams(collectionState.page + 1)}`));
    if (d === undefined) return;
    const batch = d.sets || [];
    if (!batch.length) {
      collectionState.done = true;
      return;
    }
    collectionState.page++;
    setGallerySets(gallerySets.concat(batch));
    if (gallerySets.length >= (collectionState.total || 0)) collectionState.done = true;
    appendGallery(batch);
    showCount();
    kickGallerySentinel(); // see explanation there
  } catch (_) {
    /* silent: the sentinel tries again on the next scroll */
  } finally {
    if (galleryGuard.isCurrent(gen)) collectionState.loadingMore = false;
  }
}

/**
 * Appends a following page without rebuilding the tiles already drawn.
 * @param {Tile[]} batch
 */
function appendGallery(batch) {
  const c = G('gallery');
  const grid = c.querySelector('.sgrid');
  const tbody = c.querySelector('.dt tbody');
  if (asTiles() && grid) {
    insertHtml(grid, 'beforeend', batch.map(gridCard));
    observeLazyImages(grid);
  } else if (tbody) {
    insertHtml(tbody, 'beforeend', batch.map(tableRow));
  } else {
    renderGallery(); // structure is missing (empty state)
  }
}

function maybeLoadMoreGallery() {
  if (!G('tab-gallery')?.classList.contains('active')) return;
  loadGalleryMore();
}

/**
 * Check for ourselves whether the sentinel is visible: IntersectionObserver only reports transitions, and
 * if the content beneath it is replaced, nothing loads any more until the page is scrolled up and down again.
 */
function kickGallerySentinel() {
  const sent = G('gallery-sentinel');
  if (!sent) return;
  if (sent.getBoundingClientRect().top < window.innerHeight + 600) {
    requestAnimationFrame(maybeLoadMoreGallery);
  }
}

function bindGallerySentinel() {
  const sent = G('gallery-sentinel');
  if (!sent || sent._bound) return;
  sent._bound = true;
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(
      es => {
        if (es.some(e => e.isIntersecting)) maybeLoadMoreGallery();
      },
      { rootMargin: '600px' },
    ).observe(sent);
  } else {
    window.addEventListener(
      'scroll',
      () => {
        if (sent.getBoundingClientRect().top < window.innerHeight + 600) maybeLoadMoreGallery();
      },
      { passive: true },
    );
  }
}

/**
 * restore=true reloads the depth already scrolled to in one request and keeps the scroll position:
 * starting over at page 1 shrank the document, the browser jumped to the top, and the still visible
 * sentinel never fired again. The server caps page_size at 500; beyond that the sentinel takes over.
 * @param {{restore?: boolean}} [opts]
 */
async function loadGallery(opts = {}) {
  showFilterNumber();
  // Remember depth and position BEFORE anything is reset.
  const depth = opts.restore ? Math.max(1, collectionState.page) : 1;
  const scrollY = opts.restore ? window.scrollY : null;
  // A multiple of GAL_PAGE_SIZE under the server cap — otherwise the page math for the next load-more
  // no longer lines up.
  const fetchSize = Math.min(depth * GAL_PAGE_SIZE, 480);

  // Placeholder only without tiles: an existing list stays until the response arrives, otherwise an
  // empty wall flashed up.
  const gal = G('gallery');
  if (!gallerySets.length || !gal.querySelector('.sgrid, .tw, .empty')) {
    setHtml(gal, skeletonTiles(8, tRaw('gallery.loading')));
  }
  galleryGuard.start();
  collectionState.page = 1;
  // Until the first page is there, the sentinel loads nothing more: otherwise it would request page 2 of
  // a stale list.
  collectionState.done = true;
  collectionState.loadingMore = false;
  const hadList = gallerySets.length > 0;
  const d = await galleryGuard.whenCurrent(api('GET', `/v2/sets?${galleryParams(1, fetchSize)}`));
  if (d === undefined) return;
  if (listLoadError(gal, d, { again: 'loadGallery', keep: hadList })) {
    if (hadList) renderGallery();
    return;
  }
  setGallerySets(d.sets || []);
  collectionState.total = d.total ?? gallerySets.length;
  // Align the page counter with the amount actually fetched, so the next page starts at the right offset.
  collectionState.page = Math.max(1, Math.ceil(gallerySets.length / GAL_PAGE_SIZE));
  collectionState.done = gallerySets.length >= collectionState.total;
  bindGallerySentinel();
  // If the first page doesn't fill the screen, there would never be a scroll event.
  requestAnimationFrame(maybeLoadMoreGallery);

  // The server names the themes: gallerySets only holds the pages loaded so far.
  const themeEl = G('gtheme');
  if (themeEl && Array.isArray(d.themes)) {
    const current = themeEl.value;
    setHtml(
      themeEl,
      html`${html`<option value="">${tRaw('gallery.filter.all')}</option>`}${d.themes.map(th => html`<option value="${th}"${th === current ? ' selected' : ''}>${th}</option>`)}`,
    );
    themeEl.value = current;
  }
  if (themeEl && !themeEl._bound) {
    themeEl._bound = true;
    themeEl.addEventListener('change', () => loadGallery());
  }
  renderGallery();
  loadStats();
  // Only jump back AFTER drawing — before that the document is still short and the browser would clip
  // the position again.
  if (scrollY != null) requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: 'instant' }));
}

/** "120 of 400" under the loaded part: endless scrolling otherwise gives no idea how far the list goes. */
function showCount() {
  const el = G('gallery-count');
  if (!el) return;
  const n = gallerySets.length;
  const total = Math.max(collectionState.total || 0, n);
  el.hidden = !n;
  el.textContent = n < total ? tRaw('gallery.count_partial', { shown: n, total }) : tRaw('gallery.count_all', { n });
}

function renderGallery() {
  // Filtering and sorting is done by the server (src/sets/read.ts) — this only draws what
  // is already loaded. Otherwise a filter would merely search the currently loaded page.
  const q = G('gs')?.value?.toLowerCase() || '';
  const list = gallerySets;
  const c = G('gallery');
  // A filter with no search text (theme, storage location) is a filter too: otherwise "No sets yet"
  // would show over a collection that is merely hidden.
  const filtered = !!(q || G('gtheme')?.value || locationMode('gallery'));
  // Without a single set, the fields filter and sort nothing (N5).
  G('tab-gallery')?.classList.toggle('collection-empty', !list.length && !filtered);
  if (filtered)
    reportHits(list.length ? tRaw('match.sets', { n: collectionState.total || list.length }) : galleryNoHits(q));
  showCount();
  if (!list.length) {
    setHtml(c, galleryEmpty(filtered, q));
    return;
  }
  if (asTiles()) {
    setHtml(c, html`<div class="${tileClass()}">${list.map(gridCard)}</div>`);
    observeLazyImages(c);
  } else {
    setHtml(c, setsTable(list));
    observeLazyImages(c); // was completely missing for the list view
  }
}
/** @param {string} field */
async function sortSets(field) {
  const sel = G('gsort');
  const [first, second] = COLUMNS_SORT[field];
  sel.value = sel.value === first ? second : first;
  await loadGallery();
  /** @type {HTMLElement | null} */ (
    document.querySelector(`#gallery [data-click="sortSets"][data-arg="${field}"]`)
  )?.focus();
}

// Add set via SSE stream
/** On a phone the filter sits behind an icon; the number says that a filter is currently active. */
function showFilterNumber() {
  const num = G('gallery-filter-number');
  if (!num) return;
  const n = ['gtheme', 'storage-gallery'].filter(id => /** @type {HTMLInputElement | null} */ (G(id))?.value).length;
  num.textContent = n ? String(n) : '';
  num.hidden = !n;
}

atPhoneSwitch(() => {
  if (G('gallery')?.querySelector('.sgrid, .tw, .empty.empty-state:not(.error-state)')) renderGallery();
});
/** The toggle shows the view in effect, also the phone's default before any click. */
function showViewToggle() {
  const list = currentView() === 'list';
  G('vl').classList.toggle('active', list);
  G('vg').classList.toggle('active', !list);
  G('vl').setAttribute('aria-pressed', String(list));
  G('vg').setAttribute('aria-pressed', String(!list));
}
/** @param {'grid' | 'list'} view */
function chooseGalleryView(view) {
  stored.set(VIEW_KEY, view);
  showViewToggle();
  renderGallery();
}
G('vg').onclick = () => chooseGalleryView('grid');
G('vl').onclick = () => chooseGalleryView('list');
showViewToggle();
atPhoneSwitch(showViewToggle);
// Search debounced by 250 ms: every keystroke reloads (search and sort are computed by the server) and
// rebuilds the whole grid plus the lazy-image observer — noticeably choppy for large collections.
G('gs').addEventListener('input', () => {
  clearTimeout(G('gs')._t);
  G('gs')._t = setTimeout(loadGallery, 250);
});
G('gsort').addEventListener('change', () => loadGallery());

// CSV template download: German column names in German (the importer reads both), with examples for a
// price, a used copy and a set without anything but its number.
G('btn-set-csv-template').onclick = e => {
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
subscribe('setsChanged', () => {
  loadGallery();
  loadStats();
});
subscribe('stockChanged', () => {
  loadGallery();
  loadStats();
});
subscribe('collectionLoad', o => loadGallery(o));
subscribe('metricsLoad', () => loadStats());
subscribe('collectionDraw', () => renderGallery());
subscribe('setAggregate', agg => applySetAggregate(/** @type {Partial<Tile> | null | undefined} */ (agg)));

registerActions({
  loadGallery,
  renderGallery,
  sortSets,
});
