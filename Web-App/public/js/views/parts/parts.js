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
import { listPager } from '../../components/list-pager.js';
import { loadManualParts, renderManualParts } from './manual-parts.js';
import { jumpTo, offerJump } from './parts-jump.js';
import { mountView } from '../../generic/templates.js';
import partsTemplate from '../../../../views/parts/parts.html';
import { frameFailed, frameLoading } from '../../components/view-frame.js';
import { PARTS_PAGE_SIZE, PARTS_RESTORE_PAGE, appendParts, partsState } from './parts-list.js';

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

// Paged instead of the whole wall, which would build a node per part on every tab switch; a color across a
// page boundary continues its group instead of starting a second one.

const partsGuard = loadGuard();
/** The manual list's load the set parts' first page waits for (loadBothLists). */
const manualState = viewState(() => ({ drawn: Promise.resolve() }));

/** The filters and the mode, then the page: the offline copy of the list is found by its address, order included.
 * @param {URLSearchParams} page */
function partsParams(page) {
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
  for (const [name, value] of page) p.set(name, value);
  addScopeParam(p, 'parts');
  addLocationParam(p, 'parts');
  return p;
}
/** @param {URLSearchParams} page @param {AbortSignal} signal */
const requestParts = (page, signal) => api('GET', `/v2/parts?${partsParams(page)}`, null, { signal });

const partsPager = listPager({
  view: 'parts',
  list: 'parts-main',
  end: 'parts-sentinel',
  size: PARTS_PAGE_SIZE,
  guard: partsGuard,
  request: requestParts,
  entries: d => d.parts ?? [],
  arrived: showPage,
  complete: total =>
    total ? html`<div class="text-medium list-note">${tText('parts.entries', { n: total })}</div>` : null,
  spinner: true,
});

/** @param {{ parts?: PartRow[] }} d */
function showPage(d) {
  partsState.total = Math.max(partsPager.state.total, partsPager.state.shown);
  appendParts(d.parts ?? []);
  showJumpChoices();
}

/**
 * Complete rebuild — on every filter, search or mode change. `keepPlace`: the stock changed under the
 * reader; as many parts as were loaded come back, and the list returns to the entry that was at the top.
 * @param {{ keepPlace?: boolean }} [o]
 */
async function loadPartsData(o = {}) {
  showPartsChips();
  const gen = partsGuard.start();
  const loaded = o.keepPlace ? partsPager.state.shown : 0;
  const anchorKey = o.keepPlace ? entryKey(partsState.entries[partsState.anchor]) : '';
  partsPager.reset();
  partsState.total = 0;
  partsState.entries = [];
  partsState.partsBefore = [];
  partsState.lastHead = null;
  partsState.window = null;
  partsState.stale = false;
  partsEmpty.sets = null;

  if (!loaded) frameLoading(byId('parts-main'), { kind: 'part-tiles', count: 12, label: tText('parts.loading') });
  if (!(await loadFirstPage(loaded > PARTS_PAGE_SIZE ? restorePage() : PARTS_PAGE_SIZE))) return;
  while (partsPager.state.shown < loaded && !partsPager.state.done && partsGuard.isCurrent(gen))
    if (!(await loadOn())) break;
  if (anchorKey) returnToEntry(partsState.entries.findIndex(e => entryKey(e) === anchorKey));
}

/** A guest's pages are numbered, so their size never changes within one list. */
const restorePage = () => (isGuest() ? PARTS_PAGE_SIZE : PARTS_RESTORE_PAGE);

/** One page more, or the one already on its way; false when it failed. */
async function loadOn() {
  if (!partsPager.state.loading) return partsPager.more(restorePage());
  await new Promise(r => setTimeout(r, 50));
  return true;
}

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

/** @param {number} found */
function firstPartsPage(found) {
  partsEmpty.sets = false;
  reconcilePartsEmpty();
  preparePartsShell();
  // As in the collection: a search tells screen readers how many entries it found.
  if (partsFilter.color || partsFilter.cat || byId('parts-search')?.value.trim() || byId('parts-spare')?.value)
    reportHits(tText('match.entries', { n: partsPager.state.total || found }));
}

/** Fetches the first page and draws the list anew; false when it did not come. @param {number} size */
async function loadFirstPage(size) {
  // The manual box stands above the list: drawn after the first page, it pushed the whole list down.
  const both = await partsGuard.whenCurrent(
    Promise.all([requestParts(partsPager.nextPage(size), partsGuard.signal()), manualState.drawn]),
  );
  if (both === undefined) return false;
  const [d] = both;
  if (frameFailed(byId('parts-main'), d, { again: 'loadParts' })) return false;
  partsPager.took(d);
  partsPager.watch();
  if (d.parts?.length) {
    firstPartsPage(d.parts.length);
    showPage(d);
    // Parts are many and small: the second page comes at once, or End and a quick scroll stop after the first.
    requestAnimationFrame(() => partsPager.next());
    return true;
  }
  partsEmpty.sets = true;
  reconcilePartsEmpty();
  showJumpChoices();
  return true;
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
      if (partsPager.state.done || !partsGuard.isCurrent(gen)) return null;
      return loadOn();
    },
    show: i => partsState.window?.scrollToEntry(i),
  });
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
// It stands in the filter bar: its place is kept until the colours arrive, or the search field would shrink then.
// The categories come from the same request (loadPartsHead).
byId('parts-jump-box').hidden = !['color', 'category'].includes(byId('parts-order').value);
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
