// The catalog: search sets, show details and add them to the collection.
import { subscribe } from './events.js';
import { clearerReason, loadDisplay, listLoadError } from './components.js';
import { toast } from './messages.js';
import { registerActions } from './registry.js';
import { loadGuard } from './load-guard.js';
import { locale, tRaw } from '../i18n.js';
import { api } from './api.js';
import { reportHits, G, queryAll, queryOne, setHtml, insertHtml } from './dom.js';
import { setScrollLabel } from './scrollbar.js';
import { html, joinHtml } from './escaping.js';
import { registerView } from './view-hooks.js';
import { catCard, catalogEmptyState } from './catalog-card.js';
import { viewState } from './view-state.js';

// The data source is /api/v2/catalog/* (local rb_* tables from the daily CSV sync) — paginated
// on the server side, since the catalog comprises ~25k sets.

const _catState = { page: 1, q: '', theme: '', yearFrom: '', yearTo: '', sort: 'year_desc' };
// _catItems holds the loaded sets for in-place updates (owned badge after adding to the gallery).
const loadCatalog = loadGuard();
// Windowed loading instead of infinite scroll: the year bar jumps into the middle of the list, and an appended list
// would have nothing above and below. One block per page; what comes into view is loaded, placeholders keep
// the height free.
const CAT_LIMIT = 60;
const catalogState = viewState(() => ({
  total: 0,
  pageCount: 0,
  loadedPages: /** @type {Set<any>} */ (new Set()),
  loadingPages: /** @type {Set<any>} */ (new Set()),
  scrollBound: false,
  /** @type {import('../../frontend-types/contract').CatalogSetItem[]} */
  items: [],
  /** Data range from /catalog/meta. @type {number | null} */
  yearMin: null,
  /** @type {number | null} */
  yearMax: null,
  metaLoaded: false,
  /** Year → number of sets (label on the year slider). @type {Record<number, number>} */
  yearCounts: {},
  /**
   * Measure the position of the page blocks once, then from memory: getBoundingClientRect per block and image
   * forced over 400 layouts, and dragging the bar pushed the CPU to 100 %.
   */
  /** @type {{ page: number, top: number, bottom: number }[]} */
  blockStates: [],
  // Years with their count, in the order of the list — the basis for the label on the scroll bar (see
  // _yearOnPosition).
  /** @type {import('../../frontend-types/contract').YearCount[]} */
  yearDistribution: [],
  /**
   * Only load once scrolling rests (150 ms): one drag across the whole bar would otherwise request hundreds of pages,
   * of which only the last one is looked at. During normal scrolling one does not notice the pause.
   */
  /** @type {number | null} */
  loadTimer: null,
  /** Filter of the loaded year distribution: it does not change when re-entering the tab. */
  yearDistributionFor: '',
  /** After a 429 no page loads until Retry-After has passed: every scroll pause would ask again. */
  pausedUntil: 0,
}));

/** Opened again, the current page reloads too: owned badges are then right after gallery changes. */
export function initCatalog() {
  if (!catalogState.metaLoaded) {
    catalogState.metaLoaded = true;
    _bindCatalogControls();
    loadCatalogMeta();
  }
  loadCatalogSets();
}

function _bindCatalogControls() {
  const s = G('cat-search');
  s.addEventListener('input', () => {
    clearTimeout(s._t);
    s._t = setTimeout(() => {
      _catState.q = s.value.trim();
      _catState.page = 1;
      loadCatalogSets();
    }, 350);
  });
  for (const [id, key] of /** @type {const} */ ([
    ['cat-theme', 'theme'],
    ['cat-sort', 'sort'],
  ]))
    G(id).addEventListener('change', () => {
      _catState[key] = G(id).value;
      _catState.page = 1;
      loadCatalogSets();
    });
  // Year dropdowns (precise choice) -> go through the central setter. The changed field wins: the
  // other bound is pulled along if needed (same behavior as clamping the slider handles).
  G('cat-year-from').addEventListener('change', () => {
    const from = G('cat-year-from').value;
    let to = _catState.yearTo;
    if (from && to && parseInt(from, 10) > parseInt(to, 10)) to = from;
    setCatalogYearRange(from, to);
  });
  G('cat-year-to').addEventListener('change', () => {
    const to = G('cat-year-to').value;
    let from = _catState.yearFrom;
    if (to && from && parseInt(to, 10) < parseInt(from, 10)) from = to;
    setCatalogYearRange(from, to);
  });
  // The from-to slider is gone — filtering happens via the two select fields at the top, jumping via
  // the bar on the right edge. The infinite scroll's sentinel is gone too: the page that just comes into view
  // is loaded (see _observePages).
}

async function loadCatalogMeta() {
  const d = await api('GET', '/v2/catalog/meta');
  if (!d.success) return;
  // Theme dropdown: path names ("Star Wars › UCS") with set count
  const themeEl = G('cat-theme');
  const cur = themeEl.value;
  setHtml(
    themeEl,
    html`${html`<option value="">${tRaw('catalog.filter.all_themes')}</option>`}${(d.themes || []).map(th => html`<option value="${th.id}"${String(th.id) === cur ? ' selected' : ''}>${th.name} (${th.set_count})</option>`)}`,
  );
  // Year dropdowns (from/to): descending from max to min
  const { year_min: of, year_max: bis } = d;
  if (of && bis) {
    const mk = (
      /** @type {HTMLElement | null} */ el,
      /** @type {string} */ placeholderKey,
      /** @type {string} */ yearKey,
      /** @type {string} */ cur,
    ) => {
      // "from 2015" instead of just "2015": otherwise the field shows a number when chosen that does not say which bound it is.
      let opts = html`<option value="">${tRaw(placeholderKey)}</option>`;
      for (let y = bis; y >= of; y--) {
        opts = html`${opts}${html`<option value="${y}"${String(y) === cur ? ' selected' : ''}>${tRaw(yearKey, { year: y })}</option>`}`;
      }
      if (el) setHtml(el, opts);
    };
    mk(G('cat-year-from'), 'catalog.filter.year_from', 'catalog.filter.ab_year', _catState.yearFrom);
    mk(G('cat-year-to'), 'catalog.filter.year_to', 'catalog.filter.bis_year', _catState.yearTo);
  }
  // Initialize the from-to slider
  catalogState.yearCounts = {};
  for (const yc of d.year_counts || []) catalogState.yearCounts[yc.year] = yc.n;
  catalogState.yearMin = d.year_min || null;
  catalogState.yearMax = d.year_max || null;
  _initYearRail();
}

/** Clear search, theme and years; the sorting stays. */
export function resetCatalog() {
  G('cat-search').value = '';
  G('cat-theme').value = '';
  _catState.q = '';
  _catState.theme = '';
  setCatalogYearRange('', '');
}

/**
 * Central place for year range changes — keeps dropdowns, slider and badge in sync.
 * @param {string} from
 * @param {string} to
 */
function setCatalogYearRange(from, to) {
  from = from ? String(from) : '';
  to = to ? String(to) : '';
  // From > to (possible via the dropdowns) -> swap
  if (from && to && parseInt(from, 10) > parseInt(to, 10)) {
    const tmp = from;
    from = to;
    to = tmp;
  }
  _catState.yearFrom = from;
  _catState.yearTo = to;
  _catState.page = 1;
  _syncYearUI();
  loadCatalogSets();
}

/** Pull the two select fields to the state. */
function _syncYearUI() {
  G('cat-year-from').value = _catState.yearFrom || '';
  G('cat-year-to').value = _catState.yearTo || '';
}

/**
 * @param {number} page
 */
function _catQuery(page) {
  const p = new URLSearchParams();
  if (_catState.q) p.set('q', _catState.q);
  if (_catState.theme) p.set('theme_id', _catState.theme);
  if (_catState.yearFrom) p.set('year_from', _catState.yearFrom);
  if (_catState.yearTo) p.set('year_to', _catState.yearTo);
  p.set('sort', _catState.sort);
  p.set('page', String(page));
  p.set('page_size', '60');
  return p.toString();
}

/** One block per page. The first one is filled, the others only hold space: ONE empty block instead of 60
 * placeholder tiles, with 25,000 sets that would be 25,000 elements. The height comes from the measured
 * first page, because the number of columns depends on the window. */
function catalogPages() {
  const blocks = [];
  for (let page = 1; page <= catalogState.pageCount; page++) {
    const count = page === catalogState.pageCount ? catalogState.total - (page - 1) * CAT_LIMIT : CAT_LIMIT;
    blocks.push(
      page === 1
        ? html`<div class="sgrid cat-page" data-page="1">${joinHtml(catalogState.items.map(catCard))}</div>`
        : html`<div class="cat-page cat-page-ph" data-page="${page}" data-count="${count}"></div>`,
    );
  }
  return joinHtml(blocks);
}

async function loadCatalogSets() {
  loadCatalog.start();
  catalogState.loadedPages = new Set();
  catalogState.loadingPages = new Set();
  const grid = G('catalog-grid');
  setHtml(grid, loadDisplay(tRaw('catalog.loading')));
  _catState.page = 1;
  const d = await loadCatalog.whenCurrent(api('GET', `/v2/catalog/sets?${_catQuery(1)}`));
  if (d === undefined) return;
  if (listLoadError(grid, d, { again: 'loadCatalogSets' })) return;

  catalogState.total = d.total || 0;
  catalogState.pageCount = Math.max(1, Math.ceil(catalogState.total / CAT_LIMIT));
  catalogState.items = d.sets || [];
  G('cat-count').textContent = tRaw(catalogState.total === 1 ? 'catalog.result_count_one' : 'catalog.result_count', {
    count: catalogState.total.toLocaleString(locale()),
  });
  reportHits(
    catalogState.total
      ? G('cat-count').textContent
      : tRaw('common.no_hits', { query: G('cat-search')?.value.trim() || '' }),
  );

  if (!catalogState.items.length) {
    setHtml(grid, catalogEmptyState(!!(_catState.q || _catState.theme || _catState.yearFrom || _catState.yearTo)));
    setScrollLabel(null);
    return;
  }
  setHtml(grid, catalogPages());
  catalogState.loadedPages.add(1);
  _loadYearDistribution();
  _setPlaceholderHeight();
  _observePages();
  _initYearRail();
}

/**
 * Derive the height of the empty blocks from the FIRST, real page.
 *
 * Measured instead of computed: how many tiles fit side by side is decided by the window width; every
 * estimate would be off for another window. And a wrong height is expensive here — the list jumps
 * when loading more, and one loses the spot one was just at.
 */
function _setPlaceholderHeight() {
  const first = queryOne('#catalog-grid .cat-page[data-page="1"]');
  if (!first) return;
  const height = first.offsetHeight;
  if (height < 10) return; // not drawn yet
  const proTile = height / Math.max(1, catalogState.items.length);
  for (const el of queryAll('#catalog-grid .cat-page-ph')) {
    const count = parseInt(el.dataset.count ?? '', 10) || CAT_LIMIT;
    el.style.height = Math.round(count * proTile) + 'px';
  }
}

function _measureBlocks() {
  catalogState.blockStates = [];
  for (const el of queryAll('#catalog-grid .cat-page')) {
    const r = el.getBoundingClientRect();
    catalogState.blockStates.push({
      page: parseInt(el.dataset.page ?? '', 10),
      top: r.top + window.scrollY,
      bottom: r.bottom + window.scrollY,
    });
  }
}

/**
 * @param {boolean} [immediately]
 */
function _loadVisiblePages(immediately) {
  clearTimeout(catalogState.loadTimer);
  const tun = () => {
    const top = window.scrollY - 600;
    const bottom = window.scrollY + window.innerHeight + 600;
    for (const b of catalogState.blockStates) {
      if (b.bottom >= top && b.top <= bottom) loadPage(b.page);
    }
  };
  if (immediately) tun();
  else catalogState.loadTimer = setTimeout(tun, 150);
}

/**
 * Listen to scrolling and window size: one path that always applies. An IntersectionObserver only reports
 * changes of visibility, so a block that stays visible would never load.
 */
function _observePages() {
  _measureBlocks();
  if (!catalogState.scrollBound) {
    catalogState.scrollBound = true;
    let requested = false;
    const atMovement = () => {
      if (requested) return;
      requested = true;
      // Throttled via requestAnimationFrame: a scroll event fires dozens of times per second.
      requestAnimationFrame(() => {
        requested = false;
        _loadVisiblePages();
      });
    };
    window.addEventListener('scroll', atMovement, { passive: true });
    window.addEventListener(
      'resize',
      () => {
        _measureBlocks();
        atMovement();
      },
      { passive: true },
    );
  }
  // What is already in view, immediately — that is what the user is waiting for.
  _loadVisiblePages(true);
}

/**
 * Load a page and fill its block.
 *
 * Pages already loaded or currently loading are skipped — without this check every
 * scroll step triggered the same fetch several times.
 * @param {number} page
 */
export async function loadPage(page) {
  if (page < 1 || page > catalogState.pageCount) return;
  if (catalogState.loadedPages.has(page) || catalogState.loadingPages.has(page)) return;
  if (Date.now() < catalogState.pausedUntil) return;
  catalogState.loadingPages.add(page);
  try {
    const d = await loadCatalog.whenCurrent(api('GET', `/v2/catalog/sets?${_catQuery(page)}`));
    if (d === undefined) return;
    if (d.status === 429) {
      catalogState.pausedUntil = Date.now() + (Number(d.waitSec) || 60) * 1000;
      toast(clearerReason(d).reason, 'error');
      return;
    }
    if (!d.success || !d.sets?.length) return;
    const block = queryOne(`#catalog-grid .cat-page[data-page="${page}"]`);
    if (!block) return;
    block.classList.remove('cat-page-ph');
    block.classList.add('sgrid');
    block.style.height = '';
    block.removeAttribute('data-count');
    setHtml(block, joinHtml(d.sets.map(catCard)));
    catalogState.loadedPages.add(page);
    catalogState.items = catalogState.items.concat(d.sets);
    // The block heights have changed — measure again, then check what is now additionally in view.
    _measureBlocks();
    _loadVisiblePages();
  } finally {
    catalogState.loadingPages.delete(page);
  }
}

/**
 * Update a set's owned badge in the loaded list without reloading the list (infinite scroll:
 * the scroll position is kept).
 * @param {string} setNumber
 * @param {number} qty
 */
function _patchCatalogOwned(setNumber, qty) {
  const it = catalogState.items.find(x => x.set_number === setNumber);
  if (!it) return;
  it.owned = true;
  it.owned_quantity = (parseInt(String(it.owned_quantity), 10) || 0) + (qty || 1);
  const el = document.querySelector(
    `#catalog-grid .sc[data-sn="${window.CSS && CSS.escape ? CSS.escape(setNumber) : setNumber}"]`,
  );
  if (el) {
    insertHtml(el, 'afterend', catCard(it));
    el.remove();
  }
}

// ── Register handlers with the dispatcher (see js/registry.js) ─────────────
registerActions({ loadCatalogSets });
// Added from the detail dialog: the owned badge changes in place (no reload: the scroll position stays).
subscribe('catalogSetOwned', ({ setNumber, qty }) => _patchCatalogOwned(setNumber, qty));

// The application draws the bar (#app-scrollbar); the catalog only supplies the year next to it. Read from
// the topmost visible tile — estimated only where nothing is loaded yet.
function _yearOnPosition() {
  const grid = G('catalog-grid');
  if (!grid) return null;
  // First choice: the topmost VISIBLE tile. As soon as the page is loaded, that is the truth and not a
  // calculation.
  for (const card of queryAll('.sc:not(.cat-page-ph)', grid)) {
    const r = card.getBoundingClientRect();
    if (r.bottom >= 0) {
      const year = card.dataset.year;
      if (year) return parseInt(year, 10);
      break;
    }
  }
  // Second choice: the actual distribution of the years; a linear scale over 1949–2027 is far off,
  // because the catalog stems almost entirely from the last decades.
  if (!catalogState.yearDistribution.length || !catalogState.total) return null;
  const doc = document.documentElement;
  const rollbar = Math.max(1, doc.scrollHeight - window.innerHeight);
  const share = Math.min(1, Math.max(0, window.scrollY / rollbar));
  let number = Math.round(share * (catalogState.total - 1));
  for (const entry of catalogState.yearDistribution) {
    if (number < entry.n) return entry.year;
    number -= entry.n;
  }
  return catalogState.yearDistribution[catalogState.yearDistribution.length - 1]?.year ?? null;
}

/**
 * Fetch the year distribution for the current filters.
 *
 * From the SERVER, because only it knows the filters: a distribution over the whole catalog would be just as wrong
 * with a theme or search text set as the former linear estimate. Once per list build, not while scrolling.
 */
async function _loadYearDistribution() {
  const p = new URLSearchParams();
  if (_catState.q) p.set('q', _catState.q);
  if (_catState.theme) p.set('theme_id', _catState.theme);
  p.set('sort', _catState.sort);
  if (p.toString() === catalogState.yearDistributionFor && catalogState.yearDistribution.length) return;
  catalogState.yearDistributionFor = p.toString();
  catalogState.yearDistribution = [];
  const d = await loadCatalog.whenCurrent(api('GET', `/v2/catalog/year-distribution?${p.toString()}`));
  if (d === undefined) return;
  if (d?.success) catalogState.yearDistribution = (d.years || []).filter(y => y.year);
  else catalogState.yearDistributionFor = '';
}

/** Register the label when entering the tab, unregister it when leaving. */
function _initYearRail() {
  const sensible =
    catalogState.yearMin &&
    catalogState.yearMax &&
    catalogState.yearMax > catalogState.yearMin &&
    (_catState.sort === 'year_desc' || _catState.sort === 'year_asc');
  // With "name A–Z" the years are scattered — a year in the label would say nothing there.
  setScrollLabel(
    sensible
      ? () => {
          const j = _yearOnPosition();
          return j ? String(j) : null;
        }
      : null,
  );
}

registerView('catalog', { open: initCatalog, reset: resetCatalog });
