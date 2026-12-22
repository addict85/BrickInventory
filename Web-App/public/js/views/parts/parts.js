// The parts tab: parts from sets (page by page) and the manually captured parts including capture, color choice and
// CSV import — both lists share filter and empty state.
import { stored } from '../../core/storage.js';
import { subscribe } from '../../core/events.js';
import {
  loadDisplay,
  skeletonTiles,
  listLoadError,
  condBadges,
  ownerBadges,
  tileName,
  tileOpen,
} from '../../components/components.js';
import { registerActions, genuine } from '../../core/registry.js';
import { colorName, partName, partSearch, t, tRaw } from '../../../i18n.js';
import { escHex, html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { loadGuard } from '../../core/load-guard.js';
import { imageTag, imgUrl, placeholderContent, thumbUrl } from '../../generic/images.js';
import { G, reportHits, TRASH_ICON_SVG, setHtml, atPhoneSwitch } from '../../generic/dom.js';
import { fmtN } from '../../generic/format.js';
import { addScopeParam, addLocationParam, scopeQuery } from '../../components/account-filter.js';
import { accountCurrency } from '../../core/state.js';
import { manualParts, manualQuery, manualTable, setManualParts, tablesView } from '../../components/manual-items.js';
import { registerView } from '../../core/view-hooks.js';
import {
  clearPartsFilter,
  showPartsChips,
  loadPartsFilters,
  drawPartsFilter,
  partFitsToFilter,
  partsFilter,
  partsEmpty,
  reconcilePartsEmpty,
} from '../../components/parts-filter.js';
import { colorGroups, loadPartsStats, observeImages, partsCard, partsTableRow } from '../../components/parts-cards.js';
import { viewState } from '../../core/view-state.js';
import { windowRows } from '../../components/windowed-rows.js';
import { isGuest } from '../../core/share-mode.js';
import { mountView } from '../../generic/templates.js';
import partsTemplate from '../../../../views/parts/parts.html';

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

// Paged instead of the whole wall (20 MB of nodes per tab switch); a color across a page boundary
// continues its group instead of starting a second one.

const PARTS_PAGE_SIZE = 100;
const partsState = viewState(() => ({
  page: 0, // most recently loaded page
  total: 0, // total number of groups according to the server
  shown: 0, // groups already rendered
  loading: false,
  done: false,
  /** Without IntersectionObserver the listener hangs on the window, once per page. */
  scrollBound: false,
  /** @type {IntersectionObserver | null} */
  observer: null,
  /** The list's entries so far (colour headers and parts), and its drawn part (components/windowed-rows.js).
   * @type {PartsEntry[]} */
  entries: [],
  /** The header of the newest colour group: the next page may continue it. @type {GroupHead | null} */
  lastHead: null,
  /** @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
}));
const partsGuard = loadGuard();

/**
 * Filter and mode parameters for a page query.
 * @param {number} page
 */
function partsParams(page) {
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
  p.set('page', String(page));
  p.set('page_size', String(PARTS_PAGE_SIZE));
  addScopeParam(p, 'parts');
  addLocationParam(p, 'parts');
  return p;
}

/** Complete rebuild — on every filter, search or mode change. */
async function loadPartsData() {
  showPartsChips();
  partsGuard.start();
  partsState.page = 0;
  partsState.shown = 0;
  partsState.total = 0;
  partsState.done = false;
  partsState.loading = false;
  partsState.entries = [];
  partsState.lastHead = null;
  partsState.window = null;
  partsEmpty.sets = null;

  const main = G('parts-main');
  setHtml(main, skeletonTiles(12, tRaw('parts.loading'), 'part'));
  await loadPartsPage(true);
}

/**
 * Fetch and append the next page.
 * @param {boolean} isFirst
 */
async function loadPartsPage(isFirst) {
  if (partsState.loading || partsState.done) return;
  partsState.loading = true;
  const page = partsState.page + 1;

  const d = await partsGuard.whenCurrent(
    api('GET', `/v2/parts?${partsParams(page)}`, null, { signal: partsGuard.signal() }),
  );
  // A newer load owns `loading` now: freeing it here let the sentinel fetch page 1 a second time.
  if (d === undefined) return;
  if (listLoadError(G('parts-main'), d, { again: 'loadParts', keep: !isFirst })) {
    partsState.loading = false;
    return;
  }

  const parts = d.parts || [];
  partsState.total = d.total ?? partsState.total;
  partsState.page = page;

  if (isFirst && !parts.length) {
    partsEmpty.sets = true;
    reconcilePartsEmpty();
    partsState.done = true;
    partsState.loading = false;
    updatePartsSentinel();
    return;
  }

  if (isFirst) {
    partsEmpty.sets = false;
    reconcilePartsEmpty();
    preparePartsShell();
  }
  // As in the collection: a search tells screen readers how many entries it found.
  if (isFirst && (partsFilter.color || partsFilter.cat || G('parts-search')?.value.trim() || G('parts-spare')?.value))
    reportHits(tRaw('match.entries', { n: partsState.total || parts.length }));
  appendParts(parts);

  partsState.shown += parts.length;
  // Done when everything is there or the server delivers less than a full page.
  if (parts.length < PARTS_PAGE_SIZE || (partsState.total && partsState.shown >= partsState.total))
    partsState.done = true;
  updatePartsSentinel();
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

/** A colour header: a row of its own in the one grid of all parts (a grid per colour made twelve parts in
 * twelve colours twelve almost empty grids). @param {GroupHead} g */
function groupHead(g) {
  return html`<div class="group-hd" data-group="${g.id}">
    <div class="color-dot large" data-color-hex="${escHex(g.hex, 'var(--s300)')}"></div>
    <span class="group-title">${g.color ? colorName(g.color) : tRaw('parts.color_unknown')}</span>
    <span class="group-sub">${tRaw('parts.group_types', { n: g.n })}</span>
  </div>`;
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
  if (table || G('parts-order').value !== 'color') entries.push(...parts.map(part => ({ part })));
  else
    for (const g of colorGroups(parts)) {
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
    setHtml(s, loadDisplay('', { class: 'pad-1' }));
  }
}

function bindPartsSentinel() {
  const s = G('parts-sentinel');
  if (!s) return;
  if (typeof IntersectionObserver !== 'undefined') {
    if (partsState.observer) partsState.observer.disconnect();
    partsState.observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) maybeLoadMoreParts();
      },
      { rootMargin: '600px' }, // Lead time, so that loading happens before becoming visible
    );
    partsState.observer.observe(s);
  } else if (!partsState.scrollBound) {
    // Fallback for browsers without IntersectionObserver
    partsState.scrollBound = true;
    window.addEventListener(
      'scroll',
      () => {
        const el = G('parts-sentinel');
        if (el && el.getBoundingClientRect().top < window.innerHeight + 600) maybeLoadMoreParts();
      },
      { passive: true },
    );
  }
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
G('parts-spare').addEventListener('change', loadPartsData);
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

// ── MANUAL PARTS ─────────────────────────────────────────────────────────────

async function loadManualParts() {
  const [d, v] = await Promise.all([
    api('GET', `/v2/parts/manual${manualQuery('parts', 'parts-search')}`),
    // The same filter as the list, or counter and sum would come from different scopes.
    api('GET', `/v2/finance/parts-valuation${scopeQuery('parts')}`),
  ]);
  if (!d.success) return;
  setManualParts(d.parts || []);
  renderManualParts();
  if (v.success) {
    if (G('mp-count')) G('mp-count').textContent = String(d.parts.length);
    if (G('mp-qty')) G('mp-qty').textContent = String(d.parts.reduce((s, p) => s + (p.quantity || 0), 0));
    if (G('mp-val')) G('mp-val').textContent = fmtN(v.value_total, v.currency || accountCurrency);
  }
}

function renderManualParts() {
  const el = G('manual-parts-list');
  drawPartsFilter();
  const parts = manualParts().filter(partFitsToFilter);
  reconcilePartsEmpty(!parts.length);
  if (G('manual-parts-n'))
    G('manual-parts-n').textContent = parts.length ? tRaw('parts.group_types', { n: parts.length }) : '';
  if (!parts.length) {
    el.replaceChildren();
    return;
  }
  if (tablesView('parts-view')) {
    setHtml(el, manualTable(parts, 'part'));
    if (typeof window.__bimLabelTables === 'function') window.__bimLabelTables(el.querySelector('table'));
    return;
  }
  setHtml(
    el,
    html`<div class="man-grid">
    ${parts.map(manualPartTile)}
  </div>`,
  );
}

/** One captured part as a tile; a share's guest gets it without the delete corner and its key.
 * @param {ReturnType<typeof manualParts>[number]} p */
function manualPartTile(p) {
  // Preview via the server proxy as everywhere: never the CDN image in full resolution in the tile.
  const imgSrc = imgUrl(thumbUrl(p.image_local || p.image_url) || p.image_local || p.image_url || '', true);
  const img = imgSrc
    ? imageTag({ src: imgSrc, alt: '', class: 'man-tile-img', ph: 'part' })
    : html`<span class="image-ph man-tile-img" aria-hidden="true">${placeholderContent('part')}</span>`;
  const colorRow = p.color_name
    ? html`<div class="man-tile-color">${p.color_hex ? html`<span class="man-tile-swatch" data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></span>` : ''}${colorName(p.color_name)}</div>`
    : '';
  // As for the minifigures: weighted by quantity over the acquisitions.
  const partPrice = p.avg_purchase_price ?? p.unit_price ?? p.purchase_price;
  // Unit price as in the finances with "each"; next to "×{n}" the bare amount would read as a sum.
  const priceStr = partPrice != null ? tRaw('finance.per', { price: fmtN(partPrice, accountCurrency) }) : '—';
  const condBadge = condBadges(p);
  const k = tileName();
  const open = tileOpen({
    click: 'openManDetail',
    args: ['part', p.part_number, p.color_id || 0],
    k,
    label: partName(p.part_name) || '—',
    prefix: p.bl_part_number || p.part_number,
    ...(isGuest() ? {} : { shortcut: 'Delete' }),
  });
  return html`<div class="man-tile cursor-pointer" data-click="openManDetail" data-arg="part" data-arg2="${p.part_number}" data-arg3="${p.color_id || 0}">
    ${img}
    <div class="man-tile-num" title="${p.part_number}" aria-hidden="true">${p.bl_part_number || p.part_number}</div>
    <div class="man-tile-name">${open}</div>
    ${colorRow}
    <div class="tile-more"${k.part(0)}>
    <div class="tag-row">
      <span class="qbadge">×${p.quantity}</span>${condBadge}${ownerBadges(p)}
    </div>
    <div class="price man-price">${priceStr}</div>
    </div>
    ${isGuest() ? '' : html`<div class="ca"><button type="button" class="delbtn" tabindex="-1" data-click="deleteManualPartStop"${genuine()} data-arg="${p.part_number}" data-arg2="${p.color_id || 0}" data-arg3="${p.user_id || ''}" data-key-hint="${tRaw('tile.delete_key')}" title="${t('parts.delete.title')}" aria-label="${tRaw('tile.delete_named', { name: p.bl_part_number || p.part_number })}">${TRASH_ICON_SVG}</button></div>`}
  </div>`;
}

subscribe('stockChanged', () => {
  loadParts();
  loadManualParts();
});
subscribe('loadParts', () => loadParts());

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({
  loadParts,
  setCatFilter,
  setColorFilter,
  clearPartsFilter,
});

/** Both lists; a filter change reloads only these, not the color list part-add.js adds to 'open'. */
function loadBothLists() {
  loadParts();
  loadManualParts();
}

registerView('parts', { open: loadBothLists, reload: loadBothLists, reset: resetPartsFilter });

subscribe('manualPartsChanged', () => loadManualParts());
