// The collection: metrics, gallery (tiles and list), set CSV import and deletion. It also
// reloads when a lower-level module emits 'setsChanged' or 'stockChanged'.
import { subscribe } from './events.js';
import { skeletonTiles, listLoadError } from './components.js';
import { registerActions } from './registry.js';
import { tRaw } from '../i18n.js';
import { html } from './escaping.js';
import { api } from './api.js';
import { loadGuard } from './load-guard.js';
import { observeLazyImages } from './images.js';
import { reportHits, G, queryAll, insertHtml, setHtml, phoneWidth, atPhoneSwitch } from './dom.js';
import { addScopeParam, scopeQuery, addLocationParam, locationMode } from './account-filter.js';
import { setGallerySets, gallerySets, pnlBySet, setPnlBySet } from './state.js';
import { COLUMNS_SORT, setsTable, tableRow, valueCell } from './sets-table.js';
import { loadStats } from './metrics.js';
import { galleryEmpty, galleryNoHits, gridCard, priceLine } from './set-cards.js';
import { viewState } from './view-state.js';
const collectionState = viewState(() => ({
  /** @typedef {import('./state.js').Tile} Tile */
  // ── GALLERY ───────────────────────────────────────────
  curView: 'grid',
  page: 1,
  done: false,
  loadingMore: false,
  total: 0,
}));
const asTiles = () => collectionState.curView === 'grid' || phoneWidth();

/**
 * Takes over the condition aggregate from the server: recomputing it locally used the most recently
 * recorded entry and showed "new" for [U, N] instead of "used".
 * @param {Partial<Tile> | null | undefined} agg
 */
export function applySetAggregate(agg) {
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
    updateGalleryPrices();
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
 * @param {{restore?: boolean}} [opts] restore=true keeps the DEPTH already
 *   scrolled to and the scroll position.
 *
 * ── Why restore exists (the owner's report) ─────────────────────
 * After an owner change in the purchase-price dialog, the caller simply called
 * loadGallery(). That resets _galPage to 1: whoever had scrolled down to row 50
 * suddenly faced 60 tiles instead of 300. The document shrinks, the browser
 * clamps the scrollbar to the new end — the felt "jump to the top". And
 * because the sentinel STAYS visible through this, IntersectionObserver
 * reports no transition: it only loaded again after scrolling up and back
 * down. Both exactly as reported.
 *
 * restore fetches the full depth back in ONE request (the server caps
 * page_size at MAX_PAGE_SIZE=500; above that the sentinel takes over as
 * usual) and restores the scroll position after drawing.
 */
export async function loadGallery(opts = {}) {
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
  enrichGalleryWithPrices();
}

export function renderGallery() {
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
  if (!list.length) {
    setHtml(c, galleryEmpty(filtered, q));
    return;
  }
  if (asTiles()) {
    setHtml(c, html`<div class="sgrid">${list.map(gridCard)}</div>`);
    observeLazyImages(c);
  } else {
    setHtml(c, setsTable(list));
    observeLazyImages(c); // was completely missing for the list view
  }
}
/**
 * Backfill prices into the existing tiles instead of rebuilding the whole wall: freshly built <img>
 * elements faded in again and made the gallery flicker.
 */
export function updateGalleryPrices() {
  const bySet = new Map(gallerySets.map(x => [x.set_number, x]));
  queryAll('[data-price-for]').forEach(el => {
    const s = bySet.get(el.dataset.priceFor ?? '');
    if (!s) return;
    const content = priceLine(s);
    setHtml(el, content);
    el.hidden = !content;
  });
  queryAll('[data-tab-value-for]').forEach(el => {
    const s = bySet.get(el.dataset.tabValueFor ?? '');
    if (s) setHtml(el, valueCell(s));
  });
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
export function showFilterNumber() {
  const num = G('gallery-filter-number');
  if (!num) return;
  const n = ['gtheme', 'storage-gallery'].filter(id => /** @type {HTMLInputElement | null} */ (G(id))?.value).length;
  num.textContent = n ? String(n) : '';
  num.hidden = !n;
}

atPhoneSwitch(() => {
  if (G('gallery')?.querySelector('.sgrid, .tw, .empty.empty-state:not(.error-state)')) renderGallery();
});
G('vg').onclick = () => {
  collectionState.curView = 'grid';
  G('vg').classList.add('active');
  G('vl').classList.remove('active');
  G('vg').setAttribute('aria-pressed', 'true');
  G('vl').setAttribute('aria-pressed', 'false');
  renderGallery();
};
G('vl').onclick = () => {
  collectionState.curView = 'list';
  G('vl').classList.add('active');
  G('vg').classList.remove('active');
  G('vl').setAttribute('aria-pressed', 'true');
  G('vg').setAttribute('aria-pressed', 'false');
  renderGallery();
};
// Search debounced by 250 ms: every keystroke reloads (search and sort are computed by the server) and
// rebuilds the whole grid plus the lazy-image observer — noticeably choppy for large collections.
G('gs').addEventListener('input', () => {
  clearTimeout(G('gs')._t);
  G('gs')._t = setTimeout(loadGallery, 250);
});
G('gsort').addEventListener('change', () => loadGallery());

export async function enrichGalleryWithPrices() {
  // With the account filter like loadStats(): loadGallery() calls this on every filter change.
  const pnl = await api('GET', `/v2/finance/pnl${scopeQuery('gallery')}`);
  if (!pnl.success) return;
  setPnlBySet({});
  // The server computes the tile's amount and P&L (tile_price, tile_pnl_pct in /finance/pnl,
  // src/finances/setValue.ts tileValues); in a household, every row of a set carries the same values.
  for (const s of pnl.sets) {
    if (!pnlBySet[s.set_number])
      pnlBySet[s.set_number] = { price: s.tile_price, pnl_pct: s.tile_pnl_pct, source: s.tile_source };
  }
  // Inject price data into cached sets
  setGallerySets(
    gallerySets.map(s => ({
      ...s,
      _price: pnlBySet[s.set_number]?.price || 0,
      _source: pnlBySet[s.set_number]?.source,
      _pnl_pct: pnlBySet[s.set_number]?.pnl_pct ?? undefined,
    })),
  );
  // Only backfill the price containers instead of rebuilding the whole gallery — a full renderGallery()
  // recreates every <img> and makes them fade in again (visible flicker after loading).
  updateGalleryPrices();
}

// CSV template download
G('btn-set-csv-template').onclick = e => {
  e.preventDefault();
  const csv =
    'set_number,quantity,purchase_price,condition,acquired_at\n60098-1,1,49.99,N,2024-01-15\n75192-1,2,,U,\n10497-1,1,,,\n';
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

// No comment between the names: test/bundle-smoke.test.js splits the keys at commas, and a comment
// would wander into the first name.

registerActions({
  loadGallery,
  renderGallery,
  sortSets,
});
