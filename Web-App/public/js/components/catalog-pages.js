// Windowed instead of infinite scroll: the year bar jumps into the middle of the list. Placeholders keep
// the height of pages not yet loaded.
import { clearerReason } from './components.js';
import { toast } from '../generic/messages.js';
import { byId, queryAll, queryOne, setHtml } from '../generic/dom.js';
import { joinHtml } from '../core/escaping.js';
import { catCard } from './catalog-card.js';
import { loadNearView } from '../generic/images.js';
import { viewState } from '../core/view-state.js';
import { offerRetry } from './list-pager.js';

/** @typedef {import('../../../frontend-types/api').ApiResponse<'GET', '/v2/catalog/sets'>} PageResponse */

export const CAT_LIMIT = 60;
/** Each page holds database connections on the server; two at a time keep up with scrolling. */
const PAGES_AT_ONCE = 2;
/** Loaded pages kept besides the first (which measures the placeholders): with it at most 300 tiles stay
 * drawn, however far the list was scrolled; a page farther away turns back into its placeholder. */
const PAGES_KEPT = 4;

const pagesState = viewState(() => ({
  pageCount: 0,
  loadedPages: /** @type {Set<number>} */ (new Set()),
  loadingPages: /** @type {Set<number>} */ (new Set()),
  /** Pages that failed wait for their button or the connection: a server in trouble would be asked per scroll.
   * @type {Set<number>} */
  failedPages: new Set(),
  scrollBound: false,
  /**
   * Measure the position of the page blocks once, then from memory: getBoundingClientRect per block and image
   * forced over 400 layouts, and dragging the bar pushed the CPU to 100 %.
   */
  /** @type {{ page: number, top: number, bottom: number }[]} */
  blockStates: [],
  /**
   * Only load once scrolling rests (150 ms): one drag across the whole bar would otherwise request hundreds of pages,
   * of which only the last one is looked at. During normal scrolling one does not notice the pause.
   */
  /** @type {number | null} */
  loadTimer: null,
  /** After a 429 no page loads until Retry-After has passed: every scroll pause would ask again. */
  pausedUntil: 0,
  /** Pages in view that still wait for a free slot (_startQueued). @type {number[]} */
  queue: [],
  /** Running page fetches, older list builds included: they still occupy the server. */
  pagesInFlight: 0,
  /** @type {(page: number) => Promise<PageResponse | undefined>} */
  fetchPage: async () => undefined,
  /** @type {(sets: import('../../../frontend-types/contract').CatalogSetItem[]) => void} */
  filled: () => {},
}));

/** A new list build: nothing of the old one counts as loaded or queued. */
export function resetPages() {
  pagesState.loadedPages = new Set();
  pagesState.loadingPages = new Set();
  pagesState.failedPages = new Set();
  pagesState.queue = [];
  pagesState.pageCount = 0;
}

/**
 * The blocks are in the grid, page 1 filled: from now on load what comes into view.
 * @param {number} pageCount
 * @param {(page: number) => Promise<PageResponse | undefined>} fetchPage undefined when the list was rebuilt meanwhile
 * @param {(sets: import('../../../frontend-types/contract').CatalogSetItem[]) => void} filled
 */
export function watchPages(pageCount, fetchPage, filled) {
  pagesState.pageCount = pageCount;
  pagesState.fetchPage = fetchPage;
  pagesState.filled = filled;
  pagesState.loadedPages.add(1);
  _setPlaceholderHeight();
  _observePages();
}

/** Measured on the first real page, not computed: the window decides how many tiles fit, and a wrong
 * height makes the list jump. */
function _setPlaceholderHeight() {
  const first = queryOne('#catalog-grid .cat-page[data-page="1"]');
  if (!first) return;
  const height = first.offsetHeight;
  if (height < 10) return; // not drawn yet
  const proTile = height / Math.max(1, first.childElementCount);
  for (const el of queryAll('#catalog-grid .cat-page-ph')) {
    const count = parseInt(el.dataset.count ?? '', 10) || CAT_LIMIT;
    el.style.height = Math.round(count * proTile) + 'px';
  }
}

/**
 * Only a drawn catalog has positions worth measuring: in a hidden tab every block reports 0 × 0 at the
 * same spot, and all 400 of them would count as "in view" at once.
 */
function _catalogShown() {
  const grid = byId('catalog-grid');
  return document.visibilityState === 'visible' && !!grid && grid.getClientRects().length > 0;
}

function _measureBlocks() {
  pagesState.blockStates = [];
  if (!_catalogShown()) return;
  for (const el of queryAll('#catalog-grid .cat-page')) {
    const r = el.getBoundingClientRect();
    pagesState.blockStates.push({
      page: parseInt(el.dataset.page ?? '', 10),
      top: r.top + window.scrollY,
      bottom: r.bottom + window.scrollY,
    });
  }
}

/**
 * Queue what is in view now, nearest first; what scrolled away meanwhile drops out of the queue.
 * @param {boolean} [immediately]
 */
function _loadVisiblePages(immediately) {
  clearTimeout(pagesState.loadTimer ?? undefined);
  const loadNow = () => {
    pagesState.queue = [];
    if (!_catalogShown()) return;
    const top = window.scrollY - 600;
    const bottom = window.scrollY + window.innerHeight + 600;
    const middle = window.scrollY + window.innerHeight / 2;
    const distance = (/** @type {{ top: number, bottom: number }} */ b) =>
      Math.max(0, b.top - middle, middle - b.bottom);
    pagesState.queue = pagesState.blockStates
      .filter(b => b.bottom >= top && b.top <= bottom)
      .filter(b => !pagesState.loadedPages.has(b.page) && !pagesState.loadingPages.has(b.page))
      .filter(b => !pagesState.failedPages.has(b.page))
      .sort((a, b) => distance(a) - distance(b))
      .map(b => b.page);
    _startQueued();
  };
  if (immediately) loadNow();
  else pagesState.loadTimer = setTimeout(loadNow, 150);
}

/** The loaded pages farthest from the screen go back to placeholders of their measured height. A page
 * within the loading window stays: on a tall screen it would be released and fetched again in turn. */
function _releaseFarPages() {
  const middle = window.scrollY + window.innerHeight / 2;
  const top = window.scrollY - 600;
  const bottom = window.scrollY + window.innerHeight + 600;
  const distance = (/** @type {{ top: number, bottom: number }} */ b) => Math.max(0, b.top - middle, middle - b.bottom);
  const far = pagesState.blockStates
    .filter(b => b.page !== 1 && pagesState.loadedPages.has(b.page))
    .sort((a, b) => distance(b) - distance(a));
  while (far.length > PAGES_KEPT && far[0] && (far[0].bottom < top || far[0].top > bottom)) {
    const b = /** @type {{ page: number, top: number, bottom: number }} */ (far.shift());
    const block = queryOne(`#catalog-grid .cat-page[data-page="${b.page}"]`);
    if (!block || block.contains(document.activeElement)) continue;
    block.dataset.count = String(block.childElementCount);
    block.replaceChildren();
    block.classList.remove('sgrid');
    block.classList.add('cat-page-ph');
    block.style.height = `${Math.round(b.bottom - b.top)}px`;
    pagesState.loadedPages.delete(b.page);
  }
}

function _startQueued() {
  while (pagesState.pagesInFlight < PAGES_AT_ONCE && pagesState.queue.length) {
    const page = pagesState.queue.shift();
    if (page !== undefined) loadPage(page);
  }
}

/**
 * Listen to scrolling and window size: one path that always applies. An IntersectionObserver only reports
 * changes of visibility, so a block that stays visible would never load.
 */
function _observePages() {
  _measureBlocks();
  if (!pagesState.scrollBound) {
    pagesState.scrollBound = true;
    let requested = false;
    let resized = false;
    const atMovement = () => {
      // While moving nothing new starts; where scrolling stops decides what loads.
      pagesState.queue = [];
      if (requested) return;
      requested = true;
      // Throttled via requestAnimationFrame: a scroll event fires dozens of times per second.
      requestAnimationFrame(() => {
        requested = false;
        if (resized) {
          resized = false;
          _setPlaceholderHeight();
          _measureBlocks();
        }
        _loadVisiblePages();
      });
    };
    const remeasure = () => {
      resized = true;
      atMovement();
    };
    window.addEventListener('scroll', atMovement, { passive: true });
    window.addEventListener('resize', remeasure, { passive: true });
    // A background tab measures nothing; back in front, the positions may have changed meanwhile.
    document.addEventListener('visibilitychange', remeasure);
  }
  // What is already in view, immediately — that is what the user is waiting for.
  _loadVisiblePages(true);
}

/** The reason in the page's place, which keeps its height: a grey block alone says neither that something is
 * wrong nor what to do. @param {number} page @param {PageResponse} d */
function _showFailed(page, d) {
  const block = queryOne(`#catalog-grid .cat-page[data-page="${page}"]`);
  if (!block) return;
  // A throttled one loads with the next scroll once the pause is over.
  if (d.status !== 429) pagesState.failedPages.add(page);
  block.classList.add('cat-page-failed');
  offerRetry(block, block, d, async () => {
    pagesState.failedPages.delete(page);
    if (Date.now() < pagesState.pausedUntil) _showFailed(page, d);
    else await loadPage(page);
    return pagesState.loadedPages.has(page);
  });
}

/**
 * Pages loaded or loading are skipped; otherwise every scroll step fetched again.
 * @param {number} page
 */
async function loadPage(page) {
  if (page < 1 || page > pagesState.pageCount) return;
  if (pagesState.loadedPages.has(page) || pagesState.loadingPages.has(page)) return;
  if (Date.now() < pagesState.pausedUntil) return;
  const loading = pagesState.loadingPages;
  loading.add(page);
  pagesState.pagesInFlight++;
  let filled = false;
  try {
    const d = await pagesState.fetchPage(page);
    if (d === undefined) return;
    if (d.status === 429) {
      pagesState.pausedUntil = Date.now() + (Number(d.waitSec) || 60) * 1000;
      pagesState.queue = [];
      toast(clearerReason(d).reason, 'error');
      _showFailed(page, d);
      return;
    }
    if (!d.success) {
      _showFailed(page, d);
      return;
    }
    if (!d.sets?.length) return;
    const block = queryOne(`#catalog-grid .cat-page[data-page="${page}"]`);
    if (!block) return;
    block.classList.remove('cat-page-ph', 'cat-page-failed');
    block.classList.add('sgrid');
    block.style.height = '';
    block.removeAttribute('data-count');
    setHtml(block, joinHtml(d.sets.map(catCard)));
    loadNearView(block);
    pagesState.loadedPages.add(page);
    pagesState.filled(d.sets);
    filled = true;
  } finally {
    loading.delete(page);
    pagesState.pagesInFlight = Math.max(0, pagesState.pagesInFlight - 1);
    // The block heights have changed — measure again, then check what is now in view. A failed page waits
    // for the next scroll pause instead of being asked again right away.
    if (filled) {
      _measureBlocks();
      _releaseFarPages();
      _loadVisiblePages(true);
    } else _startQueued();
  }
}
