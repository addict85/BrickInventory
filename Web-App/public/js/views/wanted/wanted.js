import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import {
  emptyState,
  reportHits,
  byId,
  XML_ICON_SVG,
  buttonBusy,
  resetButton,
  setHtml,
  elementById,
} from '../../generic/dom.js';
import { readAmount } from '../../generic/format.js';
import { setNumberFieldValid } from '../../generic/form.js';
import { toast, showError } from '../../generic/messages.js';
import { uploadCsv } from '../../components/csv-upload.js';
import { addScopeParam } from '../../components/account-filter.js';
import { selectedOwner } from '../../components/account-locations.js';
import { registerView } from '../../core/view-hooks.js';
import {
  closeTakeover,
  confirmTakeover,
  deleteWantedItem,
  takeOverWantedItem,
  wantedList,
} from '../../components/wanted-list.js';
import { subscribe } from '../../core/events.js';
import { attachSetSuggest } from '../../components/set-suggest.js';
import { listPager } from '../../components/list-pager.js';
import { loadGuard } from '../../core/load-guard.js';
import { viewState } from '../../core/view-state.js';
import { windowRows } from '../../components/windowed-rows.js';
import { showListPosition } from '../../components/list-position.js';
import { mountView } from '../../generic/templates.js';
import wantedTemplate from '../../../../views/wanted/wanted.html';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
import { row } from './wanted-row.js';

mountView(wantedTemplate);
/** @typedef {import('../../../../frontend-types/contract').WantedItem} WantedRow */

/** Like galleryParams(), without a page (no paging) and without a location; filtered on the server. */
function wantedParams() {
  const p = new URLSearchParams();
  const q = byId('mks')?.value?.trim();
  if (q) p.set('search', q);
  const c = byId('mkcond')?.value;
  if (c) p.set('condition', c);
  const so = byId('mksort')?.value;
  if (so) p.set('sort', so);
  addScopeParam(p, 'wanted');
  return p;
}

/** Clear search and condition; the sort order is not a filter and stays. */
function resetWantedFilter() {
  if (byId('mks')) byId('mks').value = '';
  if (byId('mkcond')) byId('mkcond').value = '';
  loadWanted();
}

// Page by page after the server's cursor (a share's guest by number), drawn through a window: a long
// wishlist no longer arrives in one answer and one wall of rows.
const WANTED_PAGE_SIZE = 100;
const wantedPages = viewState(() => ({
  /** @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
}));
const wantedGuard = loadGuard();
/** The filters plus the page to fetch. @param {URLSearchParams} page */
const withFilters = page => new URLSearchParams([...wantedParams(), ...page]).toString();
/** @param {URLSearchParams} page @param {AbortSignal} signal */
const requestWanted = (page, signal) => api('GET', `/v2/wanted?${withFilters(page)}`, null, { signal });

const wantedPager = listPager({
  view: 'wanted',
  list: 'mk-list',
  end: 'mk-sentinel',
  size: WANTED_PAGE_SIZE,
  guard: wantedGuard,
  request: requestWanted,
  entries: d => d.item ?? [],
  arrived: d => {
    wantedList.items = wantedList.items.concat(d.item ?? []);
    if (wantedPages.window?.connected()) wantedPages.window.grow(wantedList.items.length);
    else drawWanted(null);
  },
});

/** @param {HTMLDetailsElement | null} box */
function drawWanted(box) {
  const target = byId('mk-list');
  if (!target) return;
  const items = wantedList.items;
  // Once per page load: collapsed on a phone with entries, so the list fits the first screen; after that
  // whatever the user chose stays.
  if (box && !box.dataset.decided) {
    box.dataset.decided = '1';
    box.open = !(items.length && window.matchMedia?.('(max-width: 640px)').matches);
  }
  // Two empty-state messages: "No wanted items yet" says something about the list, "Nothing found" about
  // the filter — otherwise an unsuccessful search would look like a cleared list. Sorting doesn't count as a filter.
  const filter = wantedParams();
  filter.delete('sort');
  const filtered = !!filter.toString();
  const total = Math.max(wantedPager.state.total, items.length);
  if (filtered) reportHits(items.length ? tText('match.wanted', { n: total }) : noHitsText());
  wantedPages.window = null;
  if (!items.length) {
    frameEmpty(target, wantedEmpty(filtered));
    showListPosition('mk-position', 0, -1, 0);
    return;
  }
  target.replaceChildren();
  wantedPages.window = windowRows({
    container: target,
    count: items.length,
    render: (a, b) => wantedList.items.slice(a, b).map(row),
    estimate: 96,
    onRange: (a, b) => {
      if (byId('tab-wanted')?.classList.contains('active'))
        showListPosition('mk-position', a, b, Math.max(wantedPager.state.total, wantedList.items.length));
    },
  });
}

/** Load and draw the list. */
async function loadWanted() {
  const target = byId('mk-list');
  if (!target) return;
  wantedGuard.start();
  wantedPager.reset();
  // An error state also carries .empty-state; it steps aside for the skeleton, otherwise a retry looked like the old error.
  if (!wantedList.items.length && !target.querySelector('.mk-row, .empty-state:not(.error-state)'))
    frameLoading(target, { kind: 'rows', count: 4 });
  const d = await wantedGuard.whenCurrent(requestWanted(wantedPager.nextPage(), wantedGuard.signal()));
  if (d === undefined) return;
  const box = elementById('mk-box', HTMLDetailsElement);
  if (frameFailed(target, d, { again: 'loadWanted', keep: wantedList.items.length > 0 })) {
    // The open form pushed the error message below the fold.
    if (box && !box.dataset.decided) box.open = false;
    return;
  }
  wantedList.items = d.item ?? [];
  wantedPager.took(d);
  drawWanted(box);
  wantedPager.watch();
}

/** "Nothing found", with the search text when there is one. */
// The same name search as "Set hinzufügen": two entry points for a set should accept the same input.
const wantedNumber = byId('mk-num');
const wantedSuggest = byId('mk-num-list');
if (wantedNumber && wantedSuggest) attachSetSuggest(wantedNumber, wantedSuggest);

const noHitsText = (q = byId('mks')?.value.trim()) =>
  q ? tText('common.no_hits', { query: q }) : tText('wanted.no_results');
/** @param {boolean} filtered */
function wantedEmpty(filtered) {
  if (filtered) return emptyState({ ico: 'search', title: noHitsText(), button: resetButton('wanted') });
  return emptyState({
    ico: 'wanted',
    title: tText('wanted.empty'),
    text: tText('wanted.empty_hint'),
    button: { text: tText('wanted.first'), click: 'focusField', arg: 'mk-num', kind: 'btn-secondary' },
  });
}

/**
 * From the tab's own form — "just like sets": the same fields in the same order as the gallery's box.
 */
async function addWantedItem() {
  const num = (byId('mk-num')?.value || '').trim();
  if (!setNumberFieldValid('mk-num', num)) return;
  const release = buttonBusy(byId('mk-add'));
  try {
    const d = await api('POST', '/v2/wanted', {
      set_number: num,
      condition: byId('mk-cond')?.value || 'N',
      owner_user_id: selectedOwner('mk-owner'),
    });
    if (!d?.success) {
      showError(d);
      return;
    }
    // "was already on it" is not an error message, but not a new addition either — anyone who clicks the
    // same button twice should see the difference.
    await wantedAddedToast(d.was_new, num);
    byId('mk-num').value = '';
    await loadWanted();
  } finally {
    release();
  }
}

/**
 * From the catalog detail onto the wanted list, with the condition from cat-m-cond (a second selector
 * could disagree). The alert is optional; empty means no alert, not threshold 0.
 */
async function catalogToWanted() {
  const sn = byId('cat-modal')?.dataset.setNumber;
  if (!sn) return;
  const condition = byId('cat-m-cond')?.value === 'U' ? 'U' : 'N';
  const owner = selectedOwner('cat-m-owner');
  const release = buttonBusy(byId('cat-m-wish'));
  try {
    const d = await api('POST', '/v2/wanted', { set_number: sn, condition, owner_user_id: owner });
    if (!d.success) {
      showError(d);
      return;
    }

    // The alert is its own request: it lives in price_alerts, the same table as in the set detail – no second source of truth.
    const threshold = readAmount(byId('cat-m-alert-val')?.value);
    const alert =
      threshold != null && threshold > 0
        ? await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/alert`, {
            direction: byId('cat-m-alert-dir')?.value || 'below',
            threshold: threshold,
            condition,
          })
        : null;
    await wantedAddedToast(d.was_new, sn);
    // The set is remembered; if the alert failed, that should show (after the toast, which would otherwise sit above it).
    if (alert && !alert.success) showError(alert);
  } finally {
    release();
  }
}

/**
 * A set already in the collection says so in the toast, not only in the list's badge.
 * @param {boolean | undefined} isNew @param {string} num
 */
async function wantedAddedToast(isNew, num) {
  const nr = /-\d+$/.test(num) ? num : num + '-1';
  const own = isNew ? await api('GET', `/v2/sets/${encodeURIComponent(nr)}`) : null;
  const owned = own?.success && own.set ? own.set : null;
  toast(
    owned
      ? tText('wanted.added_already_da', { n: owned.quantity || 1 })
      : tText(isNew ? 'wanted.added' : 'wanted.already'),
    'success',
  );
}

// Search debounced (250 ms like the gallery and parts), otherwise one request per keystroke. The `?.`
// guard because this file is also loaded in tests without a DOM.
byId('mks')?.addEventListener('input', () => {
  clearTimeout(byId('mks')._t);
  byId('mks')._t = setTimeout(loadWanted, 250);
});

/**
 * Read a wanted list in from a CSV, like importFigsCsv(): both evaluate the same server response
 * (the server's CSV import response) and use the same texts — a second version of the same message would drift apart.
 */
async function importWantedCsv() {
  const owner = selectedOwner('mk-owner');
  const status = byId('mk-status');
  const d = await uploadCsv({
    field: 'mk-csv-file',
    path: '/v2/wanted/import/csv',
    fields: owner ? { owner_user_id: String(owner) } : {},
    after: loadWanted,
    show: l => {
      if (status) status.textContent = l ? tText('import.running') : '';
    },
  });
  if (d) loadWanted();
}

registerActions({
  loadWanted,
  addWantedItem,
  catalogToWanted,
  deleteWantedItem,
  takeOverWantedItem,
  closeTakeover,
  confirmTakeover,
  importWantedCsv,
});

registerView('wanted', { open: loadWanted, reset: resetWantedFilter });

/**
 * The whole row opens the detail, so the button needs the stop-wrapped form like the tiles.
 * @param {string} arg
 * @param {Event | undefined} ev
 */
function stopDeleteWantedItem(arg, ev) {
  ev?.stopPropagation();
  deleteWantedItem(arg);
}

registerActions({ stopDeleteWantedItem });

// A change from the detail dialog or a takeover: the list as it is now.
subscribe('wantedChanged', () => loadWanted());

// The wanted-list import (wanted-xml.js) loads on the first file, its buttons show from the start: the icon
// goes into its own <span> without data-i18n, which a language switch would empty.
for (const el of document.querySelectorAll('[data-wanted-icon]')) setHtml(el, XML_ICON_SVG);
