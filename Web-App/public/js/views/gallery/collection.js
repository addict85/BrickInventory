// The collection: metrics, gallery, set CSV import and deletion; reloads on 'setsChanged' or 'stockChanged'.
import { subscribe } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { LANG, tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { loadGuard } from '../../core/load-guard.js';
import { observeLazyImages } from '../../generic/images.js';
import { reportHits, byId, setHtml, phoneWidth, atPhoneSwitch, elementById, queryOne } from '../../generic/dom.js';
import { replaceDrawn, windowRowsInSteps } from '../../components/windowed-rows.js';
import { addScopeParam, addLocationParam, locationMode, scopeMode } from '../../components/account-filter.js';
import { householdAccounts } from '../../components/account-locations.js';
import { gallerySets } from '../../core/state.js';
import { setGallerySets } from '../../core/state-store.js';
import { COLUMNS_SORT, setsTable, tableRow } from '../../components/sets-table.js';
import { loadStats } from '../../components/metrics.js';
import { galleryEmpty, galleryNoHits, gridCard } from '../../components/set-cards.js';
import { showFirstSteps } from '../../components/first-steps.js';
import { background } from '../../generic/error-capture.js';
import { viewState } from '../../core/view-state.js';
import { stored } from '../../core/storage.js';
import { isGuest } from '../../core/share-mode.js';
import { registerView } from '../../core/view-hooks.js';
import { mountView } from '../../generic/templates.js';
import galleryTemplate from '../../../../views/gallery/gallery.html';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';

mountView(galleryTemplate);

/** @typedef {import('../../core/state.js').Tile} Tile */
const collectionState = viewState(() => ({
  page: 1,
  /** The next keyset page's cursor (sorts by added date or value); null: paged by number, or the end. */
  cursor: /** @type {string | null} */ (null),
  done: false,
  loadingMore: false,
  total: 0,
  // Until the first answer an empty list means "not known yet", not "no sets".
  loaded: false,
  /** The drawn part of the tiles or rows (components/windowed-rows.js). @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
  /** The first page is still being drawn step by step: the sentinel's nearness is not the list's end. */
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
// first, and only the first one counts. A share's guest route takes no cursor: it pages by number.
const KEYSET_SORTS = new Set(['', 'added_desc', 'added_asc', 'value_desc', 'value_asc', 'pnl_desc', 'pnl_asc']);
const byKeyset = () => !isGuest() && KEYSET_SORTS.has(byId('gsort')?.value ?? '');

/**
 * Current filter and sort values as query parameters; `cursor` (keyset sorts) replaces the page number.
 * @param {number} page @param {string | null} [cursor]
 */
function galleryParams(page, pageSize = GAL_PAGE_SIZE, cursor = null) {
  const p = new URLSearchParams();
  if (cursor !== null) p.set('cursor', cursor);
  else p.set('page', String(page));
  p.set('page_size', String(pageSize));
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

/** The next page's address: after the cursor, or the next page number. */
const nextPageQuery = () =>
  collectionState.cursor !== null
    ? galleryParams(0, GAL_PAGE_SIZE, collectionState.cursor)
    : galleryParams(collectionState.page + 1);

async function loadGalleryMore() {
  if (collectionState.loadingMore || collectionState.done) return;
  collectionState.loadingMore = true;
  const gen = galleryGuard.current();
  try {
    const d = await galleryGuard.whenCurrent(
      api('GET', `/v2/sets?${nextPageQuery()}`, null, { signal: galleryGuard.signal() }),
    );
    if (d === undefined) return;
    const batch = d.sets || [];
    if (!batch.length) {
      collectionState.done = true;
      return;
    }
    collectionState.page++;
    const keyset = collectionState.cursor !== null;
    if (keyset) collectionState.cursor = d.next_cursor ?? null;
    setGallerySets(gallerySets.concat(batch));
    if (gallerySets.length >= (collectionState.total || 0) || (keyset && collectionState.cursor === null))
      collectionState.done = true;
    appendGallery();
    showCount();
    kickGallerySentinel(); // see explanation there
  } catch (_) {
    /* silent: the sentinel tries again on the next scroll */
  } finally {
    if (galleryGuard.isCurrent(gen)) collectionState.loadingMore = false;
  }
}

/** A following page joins the window without rebuilding the tiles already drawn. */
function appendGallery() {
  const w = collectionState.window;
  if (w?.connected()) w.grow(gallerySets.length);
  else renderGallery(); // structure is missing (empty state)
}

function maybeLoadMoreGallery() {
  if (!byId('tab-gallery')?.classList.contains('active') || collectionState.drawing) return;
  loadGalleryMore();
}

/**
 * Check for ourselves whether the sentinel is visible: IntersectionObserver only reports transitions, and
 * if the content beneath it is replaced, nothing loads any more until the page is scrolled up and down again.
 */
function kickGallerySentinel() {
  const sent = byId('gallery-sentinel');
  if (!sent) return;
  if (sent.getBoundingClientRect().top < window.innerHeight + 600) {
    requestAnimationFrame(maybeLoadMoreGallery);
  }
}

function bindGallerySentinel() {
  const sent = byId('gallery-sentinel');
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
 * @param {import('../../../../frontend-types/api').ApiSuccess<'GET', '/v2/sets'>} d
 * @param {boolean} keyset
 */
function adoptFirstPage(d, keyset) {
  setGallerySets(d.sets || []);
  collectionState.loaded = true;
  collectionState.total = d.total ?? gallerySets.length;
  // Align the page counter with the amount actually fetched, so the next page starts at the right offset.
  collectionState.page = Math.max(1, Math.ceil(gallerySets.length / GAL_PAGE_SIZE));
  collectionState.cursor = keyset ? (d.next_cursor ?? null) : null;
  collectionState.done = gallerySets.length >= collectionState.total || (keyset && !d.next_cursor);
}

/**
 * restore=true reloads the scrolled depth in one request (capped at 500); restarting at page 1 jumped to
 * the top and the sentinel never fired again. filterOnly: search, sort, theme or storage location changed,
 * which the metrics do not depend on (they follow the account choice and the stock).
 * @param {{restore?: boolean, filterOnly?: boolean}} [opts]
 */
async function loadGallery(opts = {}) {
  showFilterNumber();
  // Remember depth and position BEFORE anything is reset.
  const depth = opts.restore ? Math.max(1, collectionState.page) : 1;
  const scrollY = opts.restore ? window.scrollY : null;
  // A multiple of GAL_PAGE_SIZE, or the next page's math no longer lines up.
  const fetchSize = Math.min(depth * GAL_PAGE_SIZE, 480);
  // Placeholders only without tiles, or an empty wall flashed up.
  const gal = byId('gallery');
  const placeholders = !gallerySets.length || !gal.querySelector('.sgrid, .tw, .empty');
  const gen = galleryGuard.start();
  collectionState.page = 1;
  // No more loading before the first page, or it would request page 2 of a stale list.
  collectionState.done = true;
  collectionState.loadingMore = false;
  const hadList = gallerySets.length > 0;
  const keyset = byKeyset();
  const answer = galleryGuard.whenCurrent(
    api('GET', `/v2/sets?${galleryParams(1, fetchSize, keyset ? '' : null)}`, null, { signal: galleryGuard.signal() }),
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
  adoptFirstPage(d, keyset);
  bindGallerySentinel();
  // If the first page doesn't fill the screen, there would never be a scroll event; if it does, the next
  // page waits for the sentinel instead of drawing sixty more tiles nobody scrolled to yet.
  requestAnimationFrame(kickGallerySentinel);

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
  const total = Math.max(collectionState.total || 0, n);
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
    reportHits(list.length ? tText('match.sets', { n: collectionState.total || list.length }) : galleryNoHits(q));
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
      requestAnimationFrame(kickGallerySentinel);
    },
  );
}
/** @param {string} field */
async function sortSets(field) {
  const sel = byId('gsort');
  const [first, second] = COLUMNS_SORT[field];
  sel.value = sel.value === first ? second : first;
  await loadGallery({ filterOnly: true });
  queryOne(`#gallery [data-click="sortSets"][data-arg="${field}"]`)?.focus();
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
