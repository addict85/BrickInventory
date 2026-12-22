// The parts tab: parts from sets (page by page) and the manually captured parts including capture, color choice and
// CSV import — both lists share filter and empty state.
import { stored } from '../../core/storage.js';
import { subscribe } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { partSearch, tRaw } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { loadGuard } from '../../core/load-guard.js';
import { G, reportHits, setHtml, atPhoneSwitch } from '../../generic/dom.js';
import { addScopeParam, addLocationParam } from '../../components/account-filter.js';
import { tablesView } from '../../components/manual-items.js';
import { registerView } from '../../core/view-hooks.js';
import {
  clearPartsFilter,
  showPartsChips,
  loadPartsFilters,
  partsFilter,
  partsEmpty,
  reconcilePartsEmpty,
} from '../../components/parts-filter.js';
import {
  colorGroups,
  groupHead,
  loadPartsStats,
  observeImages,
  partsCard,
  partsTableRow,
} from '../../components/parts-cards.js';
import { viewState } from '../../core/view-state.js';
import { windowRows } from '../../components/windowed-rows.js';
import { isGuest } from '../../core/share-mode.js';
import { showListPosition } from '../../components/list-position.js';
import { watchListEnd } from '../../components/list-end.js';
import { loadManualParts, renderManualParts } from './manual-parts.js';
import { jumpTo, offerJump } from './parts-jump.js';
import { mountView } from '../../generic/templates.js';
import partsTemplate from '../../../../views/parts/parts.html';
import { frameFailed, frameLoading } from '../../components/view-frame.js';

mountView(partsTemplate);
/** @typedef {import('../../../../frontend-types/contract').GET_api_v2_parts['parts'][number]} PartRow */
/** @typedef {{ color: string, hex: string | null | undefined, n: number, id: number }} GroupHead */
/** @typedef {{ part: PartRow, head?: undefined } | { head: GroupHead, part?: undefined }} PartsEntry */
async function loadParts() {
  // Run stats + filters in parallel, then load data (needs filters first for UI)
  await Promise.all([loadPartsStats(), loadPartsFilters()]);
  await loadPartsData();
}
function setColorFilter() {
  partsFilter.color = G('parts-color').value || null;
  loadPartsData();
  renderManualParts();
}
function setCatFilter() {
  partsFilter.cat = G('parts-cat').value || null;
  loadPartsData();
  renderManualParts();
}

/** Clear search, spare part, color, category and location filters (empty state and the chips' reset). */
function resetPartsFilter() {
  partsFilter.color = null;
  partsFilter.cat = null;
  for (const id of ['parts-search', 'parts-spare', 'parts-color', 'parts-cat']) {
    const el = G(id);
    if (el) el.value = '';
  }
  // The location has its own handler, which reloads the view itself.
  if (G('storage-parts')?.value) clearPartsFilter('storage-parts');
  else partsFilterChanged();
}

// Paged by the server's cursor instead of the whole wall (20 MB of nodes per tab switch); a color across a
// page boundary continues its group instead of starting a second one. A share's guest pages by number.

const PARTS_PAGE_SIZE = 100;
/** The server's largest page: a reload that keeps the reader's place fetches what was loaded in few steps. */
const PARTS_RESTORE_PAGE = 500;
const partsState = viewState(() => ({
  page: 0, // most recently loaded page (a guest's paging)
  /** The next page's cursor: '' before the first, null after the last. @type {string | null} */
  cursor: /** @type {string | null} */ (''),
  total: 0, // total number of parts according to the server
  shown: 0, // parts already rendered
  loading: false,
  done: false,
  /** The list's entries so far (colour headers and parts), and its drawn part (components/windowed-rows.js).
   * @type {PartsEntry[]} */
  entries: [],
  /** Parts before each entry, for the position «120–180 of 20,000» (heads count no part). @type {number[]} */
  partsBefore: [],
  /** The header of the newest colour group: the next page may continue it. @type {GroupHead | null} */
  lastHead: null,
  /** @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
  /** The first entry in view, kept while scrolling: a reopened tab or a reload returns there. */
  anchor: 0,
  /** The stock changed while the tab was hidden: its next opening loads afresh instead of keeping the list. */
  stale: true,
}));
const partsGuard = loadGuard();

/**
 * Filter and mode parameters for a page query: after the cursor, or a guest's page number.
 * @param {number} [size]
 */
function partsParams(size = PARTS_PAGE_SIZE) {
  const p = new URLSearchParams();
  if (partsFilter.color) p.set('color', partsFilter.color);
  if (partsFilter.cat) p.set('category', partsFilter.cat);
  const search = G('parts-search').value.trim();
  if (search) p.set('search', partSearch(search));
  const spare = G('parts-spare').value;
  if (spare !== '') p.set('spare', spare);
  const order = G('parts-order').value;
  if (order !== 'color') p.set('order', order);
  // Manually captured parts have their own area at the top — here only set parts.
  p.set('exclude_manual', '1');
  // in_sets is opt-in on the server (costs about 155 ms and 2 MB at 380 sets). Only the table view has
  // a column for it, the tile does not.
  if (tablesView('parts-view')) p.set('with_sets', '1');
  if (isGuest()) p.set('page', String(partsState.page + 1));
  else p.set('cursor', partsState.cursor ?? '');
  p.set('page_size', String(size));
  addScopeParam(p, 'parts');
  addLocationParam(p, 'parts');
  return p;
}

/**
 * Complete rebuild — on every filter, search or mode change. `keepPlace`: the stock changed under the
 * reader; as many parts as were loaded come back, and the list returns to the entry that was at the top.
 * @param {{ keepPlace?: boolean }} [o]
 */
async function loadPartsData(o = {}) {
  showPartsChips();
  partsGuard.start();
  const loaded = o.keepPlace ? partsState.shown : 0;
  const anchorKey = o.keepPlace ? entryKey(partsState.entries[partsState.anchor]) : '';
  partsState.page = 0;
  partsState.cursor = '';
  partsState.shown = 0;
  partsState.total = 0;
  partsState.done = false;
  partsState.loading = false;
  partsState.entries = [];
  partsState.partsBefore = [];
  partsState.lastHead = null;
  partsState.window = null;
  partsState.stale = false;
  partsEmpty.sets = null;

  if (!loaded) frameLoading(G('parts-main'), { kind: 'part-tiles', count: 12, label: tRaw('parts.loading') });
  const gen = partsGuard.current();
  await loadPartsPage(true, loaded > PARTS_PAGE_SIZE ? restorePage() : PARTS_PAGE_SIZE);
  // Stops when a page brings nothing new (an error, or the sentinel loading the same page meanwhile).
  for (let before = -1; loaded && !partsState.done && partsState.shown < loaded && partsGuard.isCurrent(gen); ) {
    if (partsState.shown === before) break;
    before = partsState.shown;
    await loadPartsPage(false, restorePage());
  }
  if (anchorKey) returnToEntry(partsState.entries.findIndex(e => entryKey(e) === anchorKey));
}

/** A guest's pages are numbered, so their size never changes within one list. */
const restorePage = () => (isGuest() ? PARTS_PAGE_SIZE : PARTS_RESTORE_PAGE);

/** A part's identity across reloads, a colour header's by its colour. @param {PartsEntry | undefined} e */
function entryKey(e) {
  if (!e) return '';
  return e.head ? `head|${e.head.color}` : `${e.part.part_number}|${e.part.color_id}|${e.part.is_spare ? 1 : 0}`;
}

/** @param {number} i */
function returnToEntry(i) {
  if (i < 0) return;
  requestAnimationFrame(() => partsState.window?.scrollToEntry(i));
}

/** Done after the last cursor page, or (a guest) when everything is there or a page comes short.
 * @param {number} found @param {number} size */
function lastPartsPage(found, size) {
  if (!isGuest()) return partsState.cursor === null;
  return found < size || (!!partsState.total && partsState.shown >= partsState.total);
}

/** @param {number} found */
function firstPartsPage(found) {
  partsEmpty.sets = false;
  reconcilePartsEmpty();
  preparePartsShell();
  // As in the collection: a search tells screen readers how many entries it found.
  if (partsFilter.color || partsFilter.cat || G('parts-search')?.value.trim() || G('parts-spare')?.value)
    reportHits(tRaw('match.entries', { n: partsState.total || found }));
}

/**
 * Fetch and append the next page.
 * @param {boolean} isFirst
 * @param {number} [size]
 */
async function loadPartsPage(isFirst, size = PARTS_PAGE_SIZE) {
  if (partsState.loading || partsState.done) return;
  partsState.loading = true;
  const page = partsState.page + 1;

  const d = await partsGuard.whenCurrent(
    api('GET', `/v2/parts?${partsParams(size)}`, null, { signal: partsGuard.signal() }),
  );
  // A newer load owns `loading` now: freeing it here let the sentinel fetch page 1 a second time.
  if (d === undefined) return;
  if (frameFailed(G('parts-main'), d, { again: 'loadParts', keep: !isFirst })) {
    partsState.loading = false;
    return;
  }

  const parts = d.parts || [];
  partsState.total = d.total ?? partsState.total;
  partsState.page = page;
  if (!isGuest()) partsState.cursor = d.next_cursor ?? null;

  if (isFirst && !parts.length) {
    partsEmpty.sets = true;
    reconcilePartsEmpty();
    partsState.done = true;
    partsState.loading = false;
    updatePartsSentinel();
    showJumpChoices();
    return;
  }
  if (isFirst) firstPartsPage(parts.length);
  appendParts(parts);

  partsState.shown += parts.length;
  partsState.done = lastPartsPage(parts.length, size);
  updatePartsSentinel();
  showJumpChoices();
  partsState.loading = false;

  // If the first page does not fill the screen, there would be no scroll event and the sentinel would stay
  // visible forever. Then load more directly.
  if (!partsState.done && isFirst) requestAnimationFrame(maybeLoadMoreParts);
}

/** Create the basic skeleton depending on the view mode (once per rebuild). */
function preparePartsShell() {
  const main = G('parts-main');
  if (tablesView('parts-view')) {
    setHtml(
      main,
      html`${html`<div class="tw"><table class="dt" aria-label="${tRaw('nav.parts')}"><thead><tr>`}${html`<th>${tRaw('col.image_th')}</th><th>${tRaw('col.part_nr')}</th><th>${tRaw('col.name')}</th>`}${html`<th>${tRaw('col.color')}</th><th>${tRaw('col.category')}</th><th>${tRaw('detail.qty')}</th>`}${html`<th>${tRaw('col.sets')}</th>`}${html`</tr></thead><tbody class="parts-body"></tbody></table></div>`}`,
    );
  } else {
    setHtml(main, html`<div class="parts-list"></div>`);
  }
  // parts-list and parts-body are replaced on every rebuild, hence classes; the sentinel is static.
  bindPartsSentinel();
}

/**
 * A colour that goes on from the previous page gets no second heading; its count grows instead.
 * @param {HTMLElement} list @param {ReturnType<typeof colorGroups>[number]} g
 */
function appendGroup(list, g) {
  const entries = partsState.entries;
  const last = partsState.lastHead;
  if (last && last.color === g.color) {
    last.n += g.parts.length;
    const drawn = list.querySelector(`.group-hd[data-group="${last.id}"] .group-sub`);
    if (drawn) drawn.textContent = tRaw('parts.group_types', { n: last.n });
  } else {
    partsState.lastHead = { color: g.color, hex: g.hex, n: g.parts.length, id: entries.length };
    entries.push({ head: partsState.lastHead });
  }
  entries.push(...g.parts.map(part => ({ part })));
}

/**
 * Append a page to the existing display. Grouped by colour, a header joins the entries before its parts;
 * a colour that continues from the last page raises that header's count instead.
 * @param {PartRow[]} parts
 */
function appendParts(parts) {
  const table = tablesView('parts-view');
  const list = G('parts-main').querySelector(table ? 'tbody.parts-body' : '.parts-list');
  if (!(list instanceof HTMLElement)) return;
  const entries = partsState.entries;
  const from = entries.length;
  if (table || G('parts-order').value !== 'color') entries.push(...parts.map(part => ({ part })));
  else for (const g of colorGroups(parts)) appendGroup(list, g);
  countParts(from);
  if (partsState.window?.connected()) partsState.window.grow(entries.length);
  else
    partsState.window = windowRows({
      container: list,
      count: entries.length,
      render: (a, b) =>
        entries.slice(a, b).map(e => (e.head ? groupHead(e.head) : table ? partsTableRow(e.part) : partsCard(e.part))),
      fullWidth: i => !!entries[i]?.head,
      estimate: table ? 70 : 230,
      estimateFull: 60,
      inserted: () => observeImages(list),
      onRange: partsInView,
    });
}

/** Parts before each new entry from `from` on, for partsInView(). @param {number} from */
function countParts(from) {
  const { entries, partsBefore } = partsState;
  let n = from ? (partsBefore[from - 1] ?? 0) + (entries[from - 1]?.part ? 1 : 0) : 0;
  for (let i = from; i < entries.length; i++) {
    partsBefore.push(n);
    if (entries[i]?.part) n++;
  }
}

/** The parts in view as «120–180 of 20,000», counted over the whole list, not the loaded part.
 * @param {number} first @param {number} last entries; last < first: none in view */
function partsInView(first, last) {
  if (!G('tab-parts')?.classList.contains('active')) return;
  partsState.anchor = Math.max(0, first);
  const before = partsState.partsBefore;
  const a = (before[first] ?? 0) + 1;
  const b = (before[last] ?? 0) + (partsState.entries[last]?.part ? 1 : 0);
  showListPosition('parts-position', a - 1, b - 1, Math.max(partsState.total, partsState.shown));
}

/** The jump by colour or by category, when the list is ordered by it and not filtered to one. */
function showJumpChoices() {
  const order = G('parts-order').value;
  const loaded = partsState.entries.length > 0;
  if (order === 'category') offerJump('category', !partsFilter.cat && loaded);
  else offerJump('color', order === 'color' && !partsFilter.color && loaded);
}

/** Scrolls to a group's first entry; pages not loaded yet follow first. @this {HTMLSelectElement} */
async function jumpInParts() {
  const gen = partsGuard.current();
  await jumpTo(this, {
    entries: () => partsState.entries,
    more: () => {
      if (partsState.done || !partsGuard.isCurrent(gen)) return null;
      // A page already on its way: wait for it instead of asking again (and spinning without a pause).
      if (partsState.loading) return new Promise(r => setTimeout(r, 50));
      return loadPartsPage(false, restorePage());
    },
    show: i => partsState.window?.scrollToEntry(i),
  });
}

/** Loading hint or final row below the list. */
function updatePartsSentinel() {
  const s = G('parts-sentinel');
  if (!s) return;
  if (partsState.done) {
    setHtml(
      s,
      partsState.total
        ? html`<div class="text-medium list-note">${tRaw('parts.entries', { n: partsState.total })}</div>`
        : '',
    );
  } else {
    frameLoading(s, { class: 'pad-1' });
  }
}

function bindPartsSentinel() {
  watchListEnd(G('parts-sentinel'), maybeLoadMoreParts);
}

function maybeLoadMoreParts() {
  if (partsState.done || partsState.loading) return;
  // Only load if the parts tab is actually visible.
  const tab = G('tab-parts');
  if (tab && !tab.classList.contains('active')) return;
  loadPartsPage(false);
}

/**
 * The search text applies to BOTH lists of the tab: the filter bar stands above the manual parts, so
 * they must filter along. One debounce for both, so that no list can be forgotten.
 */
function partsFilterChanged() {
  loadPartsData();
  loadManualParts();
}
G('parts-search').addEventListener('input', () => {
  clearTimeout(G('parts-search')._t);
  G('parts-search')._t = setTimeout(partsFilterChanged, 350);
});
G('parts-spare').addEventListener('change', () => loadPartsData());
// The order is a preference, not a filter: it stays in the browser.
const PARTS_ORDER_KEY = 'bim_parts_order';
const storedOrder = stored.get(PARTS_ORDER_KEY);
// Values remembered before API v2 named the order in German.
// German on purpose: sort order stored by earlier versions
const rememberedOrder = storedOrder === 'farbe' ? 'color' : storedOrder === 'menge' ? 'quantity' : storedOrder;
if (rememberedOrder && [...G('parts-order').querySelectorAll('option')].some(o => o.value === rememberedOrder))
  G('parts-order').value = rememberedOrder;
G('parts-order').addEventListener('change', () => {
  stored.set(PARTS_ORDER_KEY, G('parts-order').value);
  loadPartsData();
});
/**
 * The view switch applies to both lists. The set parts reload (the table needs with_sets=1), the
 * manual ones are only redrawn: they already have the data, a second fetch would only be waiting time.
 */
function partsViewChanged() {
  loadPartsData();
  renderManualParts();
}
G('parts-view').addEventListener('change', partsViewChanged);
atPhoneSwitch(() => {
  if (G('parts-view').value === 'table') partsViewChanged();
});

// Changed under the open list (a detail dialog above it): the list reloads where the reader is. A hidden
// tab only notes it and loads afresh with its next opening.
subscribe('stockChanged', () => {
  if (!G('tab-parts')?.classList.contains('active')) {
    partsState.stale = true;
    return;
  }
  Promise.all([loadPartsStats(), loadPartsFilters()]).then(() => loadPartsData({ keepPlace: true }));
  loadManualParts();
});
subscribe('loadParts', () => loadParts());

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({
  loadParts,
  setCatFilter,
  setColorFilter,
  clearPartsFilter,
  jumpInParts,
});

/** Both lists; a filter change reloads only these, not the color list part-add.js adds to 'open'. */
function loadBothLists() {
  loadParts();
  loadManualParts();
}

/** Back on the tab with nothing changed: the list stays as it was, and so does the reader's place. */
function openParts() {
  if (!partsState.stale && partsState.window?.connected()) {
    returnToEntry(partsState.anchor);
    return;
  }
  loadBothLists();
}

registerView('parts', { open: openParts, reload: loadBothLists, reset: resetPartsFilter });

subscribe('manualPartsChanged', () => loadManualParts());
