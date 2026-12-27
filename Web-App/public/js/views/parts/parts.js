// The parts tab: parts from sets (page by page) and the manually captured parts including capture, color choice and
// CSV import — both lists share filter and empty state.
import { stored } from '../../core/storage.js';
import { subscribe } from '../../core/events.js';
import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { setPartSearch } from '../../core/foreign-words.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { loadGuard } from '../../core/load-guard.js';
import { viewState } from '../../core/view-state.js';
import { byId, reportHits, setHtml, atPhoneSwitch } from '../../generic/dom.js';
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
import { loadPartsStats } from '../../components/parts-cards.js';
import { isGuest } from '../../core/share-mode.js';
import { watchListEnd } from '../../components/list-end.js';
import { loadManualParts, renderManualParts } from './manual-parts.js';
import { jumpTo, offerJump } from './parts-jump.js';
import { mountView } from '../../generic/templates.js';
import partsTemplate from '../../../../views/parts/parts.html';
import { frameFailed, frameLoading } from '../../components/view-frame.js';
import { PARTS_PAGE_SIZE, PARTS_RESTORE_PAGE, appendParts, partsState, updatePartsSentinel } from './parts-list.js';

mountView(partsTemplate);
/** @typedef {import('../../../../frontend-types/contract').GET_api_v2_parts['parts'][number]} PartRow */
/** @typedef {import('./parts-list.js').PartsEntry} PartsEntry */
async function loadParts() {
  await loadPartsHead();
  await loadPartsData();
}
/** Stats and filters in parallel; the jump choice comes from the filter's colours, before the rows. */
async function loadPartsHead() {
  await Promise.all([loadPartsStats(), loadPartsFilters()]);
  showJumpChoices();
}
function setColorFilter() {
  partsFilter.color = byId('parts-color').value || null;
  loadPartsData();
  renderManualParts();
}
function setCatFilter() {
  partsFilter.cat = byId('parts-cat').value || null;
  loadPartsData();
  renderManualParts();
}

/** Clear search, spare part, color, category and location filters (empty state and the chips' reset). */
function resetPartsFilter() {
  partsFilter.color = null;
  partsFilter.cat = null;
  for (const id of ['parts-search', 'parts-spare', 'parts-color', 'parts-cat']) {
    const el = byId(id);
    if (el) el.value = '';
  }
  // The location has its own handler, which reloads the view itself.
  if (byId('storage-parts')?.value) clearPartsFilter('storage-parts');
  else partsFilterChanged();
}

// Paged by the server's cursor instead of the whole wall, which would build a node per part on every tab
// switch; a color across a page boundary continues its group instead of starting a second one. A share's
// guest pages by number.

const partsGuard = loadGuard();
/** The manual list's load the set parts' first page waits for (loadBothLists). */
const manualState = viewState(() => ({ drawn: Promise.resolve() }));

/**
 * Filter and mode parameters for a page query: after the cursor, or a guest's page number.
 * @param {number} [size]
 */
function partsParams(size = PARTS_PAGE_SIZE) {
  const p = new URLSearchParams();
  if (partsFilter.color) p.set('color', partsFilter.color);
  if (partsFilter.cat) p.set('category', partsFilter.cat);
  const search = byId('parts-search').value.trim();
  if (search) setPartSearch(p, search);
  const spare = byId('parts-spare').value;
  if (spare !== '') p.set('spare', spare);
  const order = byId('parts-order').value;
  if (order !== 'color') p.set('order', order);
  // Manually captured parts have their own area at the top — here only set parts.
  p.set('exclude_manual', '1');
  // in_sets is opt-in on the server: it joins every set holding the part and grows with the collection.
  // Only the table view has a column for it, the tile does not.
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

  if (!loaded) frameLoading(byId('parts-main'), { kind: 'part-tiles', count: 12, label: tText('parts.loading') });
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
  if (partsFilter.color || partsFilter.cat || byId('parts-search')?.value.trim() || byId('parts-spare')?.value)
    reportHits(tText('match.entries', { n: partsState.total || found }));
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

  const fetched = api('GET', `/v2/parts?${partsParams(size)}`, null, { signal: partsGuard.signal() });
  // The manual box stands above the list: drawn after the first page, it pushed the whole list down.
  const d = await partsGuard.whenCurrent(
    isFirst ? Promise.all([fetched, manualState.drawn]).then(([r]) => r) : fetched,
  );
  // A newer load owns `loading` now: freeing it here let the sentinel fetch page 1 a second time.
  if (d === undefined) return;
  if (frameFailed(byId('parts-main'), d, { again: 'loadParts', keep: !isFirst })) {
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
  const main = byId('parts-main');
  if (tablesView('parts-view')) {
    setHtml(
      main,
      html`${html`<div class="tw"><table class="dt" aria-label="${tText('nav.parts')}"><thead><tr>`}${html`<th>${tText('col.image_th')}</th><th>${tText('col.part_nr')}</th><th>${tText('col.name')}</th>`}${html`<th>${tText('col.color')}</th><th>${tText('col.category')}</th><th>${tText('detail.qty')}</th>`}${html`<th>${tText('col.sets')}</th>`}${html`</tr></thead><tbody class="parts-body"></tbody></table></div>`}`,
    );
  } else {
    setHtml(main, html`<div class="parts-list"></div>`);
  }
  // parts-list and parts-body are replaced on every rebuild, hence classes; the sentinel is static.
  bindPartsSentinel();
}

/** The jump by colour or by category, when the list is ordered by it and not filtered to one. */
function showJumpChoices() {
  const order = byId('parts-order').value;
  // Offered while the rows load (it must not push them down on arrival); gone when the list is empty.
  const loaded = partsEmpty.sets !== true;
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

function bindPartsSentinel() {
  watchListEnd(byId('parts-sentinel'), maybeLoadMoreParts);
}

function maybeLoadMoreParts() {
  if (partsState.done || partsState.loading) return;
  // Only load if the parts tab is actually visible.
  const tab = byId('tab-parts');
  if (tab && !tab.classList.contains('active')) return;
  loadPartsPage(false);
}

/**
 * The search text applies to BOTH lists of the tab: the filter bar stands above the manual parts, so
 * they must filter along. One debounce for both, so that no list can be forgotten.
 */
function partsFilterChanged() {
  manualState.drawn = loadManualParts().catch(() => {});
  loadPartsData();
}
byId('parts-search').addEventListener('input', () => {
  clearTimeout(byId('parts-search')._t);
  byId('parts-search')._t = setTimeout(partsFilterChanged, 350);
});
byId('parts-spare').addEventListener('change', () => loadPartsData());
// The order is a preference, not a filter: it stays in the browser.
const PARTS_ORDER_KEY = 'bim_parts_order';
const storedOrder = stored.get(PARTS_ORDER_KEY);
// Values remembered before API v2 named the order in German (compat: browser-german-storage).
// German on purpose: sort order stored by earlier versions
const rememberedOrder = storedOrder === 'farbe' ? 'color' : storedOrder === 'menge' ? 'quantity' : storedOrder;
if (rememberedOrder && [...byId('parts-order').querySelectorAll('option')].some(o => o.value === rememberedOrder))
  byId('parts-order').value = rememberedOrder;
byId('parts-order').addEventListener('change', () => {
  stored.set(PARTS_ORDER_KEY, byId('parts-order').value);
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
byId('parts-view').addEventListener('change', partsViewChanged);
atPhoneSwitch(() => {
  if (byId('parts-view').value === 'table') partsViewChanged();
});

// Its labels and filters are drawn by script: a hidden tab redraws in the new language when next opened
// (the open one reloads at once, view-filters.js).
subscribe('languageChanged', ({ realSwitch }) => {
  if (realSwitch && !byId('tab-parts')?.classList.contains('active')) partsState.stale = true;
});

// Changed under the open list (a detail dialog above it): the list reloads where the reader is. A hidden
// tab only notes it and loads afresh with its next opening.
subscribe('stockChanged', () => {
  if (!byId('tab-parts')?.classList.contains('active')) {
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
  // The jump choice and the manual box stand above the set parts, the box can be screens tall: on the
  // first load all of it shows at once, or each arrival pushed what the reader already saw down.
  const tab = byId('tab-parts');
  const first = partsEmpty.manual === null;
  if (first) tab?.classList.add('parts-settling');
  manualState.drawn = loadManualParts().catch(() => {});
  const head = loadPartsHead();
  head.then(() => loadPartsData());
  if (first) Promise.allSettled([head, manualState.drawn]).then(() => tab?.classList.remove('parts-settling'));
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
