// The catalog: search sets, show details and add them to the collection.
import { subscribe } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { loadGuard } from '../../core/load-guard.js';
import { locale, tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { reportHits, byId, queryAll, setHtml, insertHtml } from '../../generic/dom.js';
import { setScrollLabel } from '../../generic/scrollbar.js';
import { html, joinHtml } from '../../core/escaping.js';
import { registerView } from '../../core/view-hooks.js';
import { catCard, catalogEmptyState } from '../../components/catalog-card.js';
import { loadNearView } from '../../generic/images.js';
import { viewState } from '../../core/view-state.js';
import { CAT_LIMIT, resetPages, watchPages } from '../../components/catalog-pages.js';
import { mountView } from '../../generic/templates.js';
import catalogTemplate from '../../../../views/catalog/catalog.html';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';

mountView(catalogTemplate);

// The data source is /api/v2/catalog/* (local rb_* tables from the daily CSV sync) — paginated
// on the server side, since the catalog comprises ~25k sets.

const _catState = { page: 1, q: '', theme: '', yearFrom: '', yearTo: '', sort: 'year_desc' };
// _catItems holds the loaded sets for in-place updates (owned badge after adding to the gallery).
const loadCatalog = loadGuard();
const catalogState = viewState(() => ({
  total: 0,
  pageCount: 0,
  /** @type {import('../../../../frontend-types/contract').CatalogSetItem[]} */
  items: [],
  /** Data range from /catalog/meta. @type {number | null} */
  yearMin: null,
  /** @type {number | null} */
  yearMax: null,
  metaLoaded: false,
  /** Year → number of sets (label on the year slider). @type {Record<number, number>} */
  yearCounts: {},
  // Years with their count, in the order of the list — the basis for the label on the scroll bar (see
  // _yearOnPosition).
  /** @type {import('../../../../frontend-types/contract').YearCount[]} */
  yearDistribution: [],
  /** Filter of the loaded year distribution: it does not change when re-entering the tab. */
  yearDistributionFor: '',
  /** The server's cursor for a page, once the page before it answered: scrolling on follows it, a jump
   * to a page nobody reached yet asks by number. @type {Map<number, string>} */
  cursors: /** @type {Map<number, string>} */ (new Map()),
}));

/** Opened again, the current page reloads too: owned badges are then right after gallery changes.
 * @internal the catalog test drives it through moduleWindow() */
export function initCatalog() {
  if (!catalogState.metaLoaded) {
    catalogState.metaLoaded = true;
    _bindCatalogControls();
    loadCatalogMeta();
  }
  loadCatalogSets();
}

function _bindCatalogControls() {
  const s = byId('cat-search');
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
    byId(id).addEventListener('change', () => {
      _catState[key] = byId(id).value;
      _catState.page = 1;
      loadCatalogSets();
    });
  // Year dropdowns (precise choice) -> go through the central setter. The changed field wins: the
  // other bound is pulled along if needed (same behavior as clamping the slider handles).
  byId('cat-year-from').addEventListener('change', () => {
    const from = byId('cat-year-from').value;
    let to = _catState.yearTo;
    if (from && to && parseInt(from, 10) > parseInt(to, 10)) to = from;
    setCatalogYearRange(from, to);
  });
  byId('cat-year-to').addEventListener('change', () => {
    const to = byId('cat-year-to').value;
    let from = _catState.yearFrom;
    if (to && from && parseInt(to, 10) < parseInt(from, 10)) from = to;
    setCatalogYearRange(from, to);
  });
  // Filters are the two selects at the top; the page in view loads (see _observePages).
}

async function loadCatalogMeta() {
  const d = await api('GET', '/v2/catalog/meta');
  if (!d.success) return;
  // Theme dropdown: path names ("Star Wars › UCS") with set count
  const themeEl = byId('cat-theme');
  const cur = themeEl.value;
  setHtml(
    themeEl,
    html`${html`<option value="">${tText('catalog.filter.all_themes')}</option>`}${(d.themes || []).map(th => html`<option value="${th.id}"${String(th.id) === cur ? ' selected' : ''}>${th.name} (${th.set_count})</option>`)}`,
  );
  // Year dropdowns (from/to): descending from max to min
  const { year_min: first, year_max: last } = d;
  if (first && last) {
    const mk = (
      /** @type {HTMLElement | null} */ el,
      /** @type {string} */ placeholderKey,
      /** @type {string} */ yearKey,
      /** @type {string} */ cur,
    ) => {
      // "from 2015" instead of just "2015": otherwise the field shows a number when chosen that does not say which bound it is.
      let opts = html`<option value="">${tText(placeholderKey)}</option>`;
      for (let y = last; y >= first; y--) {
        opts = html`${opts}${html`<option value="${y}"${String(y) === cur ? ' selected' : ''}>${tText(yearKey, { year: y })}</option>`}`;
      }
      if (el) setHtml(el, opts);
    };
    mk(byId('cat-year-from'), 'catalog.filter.year_from', 'catalog.filter.ab_year', _catState.yearFrom);
    mk(byId('cat-year-to'), 'catalog.filter.year_to', 'catalog.filter.bis_year', _catState.yearTo);
  }
  // Initialize the from-to slider
  catalogState.yearCounts = {};
  for (const yc of d.year_counts || []) catalogState.yearCounts[yc.year] = yc.n;
  catalogState.yearMin = d.year_min || null;
  catalogState.yearMax = d.year_max || null;
  _initYearRail();
}

/** Clear search, theme and years; the sorting stays. */
function resetCatalog() {
  byId('cat-search').value = '';
  byId('cat-theme').value = '';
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
  byId('cat-year-from').value = _catState.yearFrom || '';
  byId('cat-year-to').value = _catState.yearTo || '';
}

/**
 * After the cursor where the page before it named one, else by number (the first page starts the cursor).
 * @param {number} page
 */
function _catQuery(page) {
  const p = new URLSearchParams();
  if (_catState.q) p.set('q', _catState.q);
  if (_catState.theme) p.set('theme_id', _catState.theme);
  if (_catState.yearFrom) p.set('year_from', _catState.yearFrom);
  if (_catState.yearTo) p.set('year_to', _catState.yearTo);
  p.set('sort', _catState.sort);
  const cursor = page === 1 ? '' : catalogState.cursors.get(page);
  if (cursor === undefined) p.set('page', String(page));
  else p.set('cursor', cursor);
  p.set('page_size', String(CAT_LIMIT));
  return p.toString();
}

/** Remembers the cursor of the page after `page`. @param {number} page @param {{ next_cursor?: string | null }} d */
function _keepCursor(page, d) {
  if (d.next_cursor) catalogState.cursors.set(page + 1, d.next_cursor);
}

/** One empty block per page instead of placeholder tiles (25,000 elements); its height from the first page. */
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

/** "0 sets in the catalog" is true only without a filter; with one, only the filter finds nothing.
 * @param {number} total @param {boolean} filtered */
function resultCount(total, filtered) {
  if (!total && filtered) return tText('catalog.no_results');
  return tText(total === 1 ? 'catalog.result_count_one' : 'catalog.result_count', {
    count: total.toLocaleString(locale()),
  });
}

async function loadCatalogSets() {
  loadCatalog.start();
  resetPages();
  const grid = byId('catalog-grid');
  frameLoading(grid, { kind: 'tiles', count: 8, label: tText('catalog.loading') });
  _catState.page = 1;
  catalogState.cursors = new Map();
  const d = await loadCatalog.whenCurrent(
    api('GET', `/v2/catalog/sets?${_catQuery(1)}`, null, { signal: loadCatalog.signal() }),
  );
  if (d === undefined) return;
  _keepCursor(1, d);
  if (frameFailed(grid, d, { again: 'loadCatalogSets' })) return;

  catalogState.total = d.total || 0;
  catalogState.pageCount = Math.max(1, Math.ceil(catalogState.total / CAT_LIMIT));
  catalogState.items = d.sets || [];
  const filtered = !!(_catState.q || _catState.theme || _catState.yearFrom || _catState.yearTo);
  byId('cat-count').textContent = resultCount(catalogState.total, filtered);
  reportHits(byId('cat-count').textContent);

  if (!catalogState.items.length) {
    frameEmpty(grid, catalogEmptyState(filtered));
    setScrollLabel(null);
    return;
  }
  setHtml(grid, catalogPages());
  loadNearView(grid);
  _loadYearDistribution();
  watchPages(
    catalogState.pageCount,
    page =>
      loadCatalog
        .whenCurrent(api('GET', `/v2/catalog/sets?${_catQuery(page)}`, null, { signal: loadCatalog.signal() }))
        .then(r => {
          if (r?.success) _keepCursor(page, r);
          return r;
        }),
    sets => {
      catalogState.items = catalogState.items.concat(sets);
    },
  );
  _initYearRail();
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
  if (el?.parentElement) {
    const block = el.parentElement;
    insertHtml(el, 'afterend', catCard(it));
    el.remove();
    loadNearView(block);
  }
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({ loadCatalogSets });
// Added from the detail dialog: the owned badge changes in place (no reload: the scroll position stays).
subscribe('catalogSetOwned', ({ setNumber, qty }) => _patchCatalogOwned(setNumber, qty));

// The application draws the bar (#app-scrollbar); the catalog only supplies the year next to it. Read from
// the topmost visible tile — estimated only where nothing is loaded yet.
function _yearOnPosition() {
  const grid = byId('catalog-grid');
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

/** From the server, which knows the filters; once per list build, not while scrolling. */
async function _loadYearDistribution() {
  const p = new URLSearchParams();
  if (_catState.q) p.set('q', _catState.q);
  if (_catState.theme) p.set('theme_id', _catState.theme);
  p.set('sort', _catState.sort);
  if (p.toString() === catalogState.yearDistributionFor && catalogState.yearDistribution.length) return;
  catalogState.yearDistributionFor = p.toString();
  catalogState.yearDistribution = [];
  const d = await loadCatalog.whenCurrent(
    api('GET', `/v2/catalog/year-distribution?${p.toString()}`, null, { signal: loadCatalog.signal() }),
  );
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
