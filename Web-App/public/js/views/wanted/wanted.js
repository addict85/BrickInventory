import { genuine, registerActions } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import {
  emptyState,
  reportHits,
  ico,
  G,
  TRASH_ICON_SVG,
  XML_ICON_SVG,
  buttonBusy,
  resetButton,
  setHtml,
} from '../../generic/dom.js';
import { fmtN, readAmount } from '../../generic/format.js';
import { setNumberFieldValid } from '../../generic/form.js';
import { toast, showError } from '../../generic/messages.js';
import { tileName } from '../../components/components.js';
import { uploadCsv } from '../../components/csv-upload.js';
import { addScopeParam } from '../../components/account-filter.js';
import { accountCurrency } from '../../core/state.js';
import { selectedOwner } from '../../components/account-locations.js';
import { registerView } from '../../core/view-hooks.js';
import {
  closeTakeover,
  conditionText,
  confirmTakeover,
  deleteWantedItem,
  takeOverWantedItem,
  wantedList,
} from '../../components/wanted-list.js';
import { subscribe } from '../../core/events.js';
import { attachSetSuggest } from '../../components/set-suggest.js';
import { isGuest } from '../../core/share-mode.js';
import { loadGuard } from '../../core/load-guard.js';
import { viewState } from '../../core/view-state.js';
import { windowRows } from '../../components/windowed-rows.js';
import { showListPosition } from '../../components/list-position.js';
import { mountView } from '../../generic/templates.js';
import wantedTemplate from '../../../../views/wanted/wanted.html';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';

mountView(wantedTemplate);
/** @typedef {import('../../../../frontend-types/contract').WantedItem} WantedRow */

/** @param {string | null | undefined} raw */
function wantedImage(raw) {
  if (raw) return imageTag({ src: imgUrl(thumbUrl(raw) || raw, 'only'), alt: '', class: 'image-56', ph: 'set' });
  return html`<span class="image-ph image-56" aria-hidden="true">${placeholderContent('set')}</span>`;
}

/** @param {Parameters<typeof row>[0]} w */
function marketPrice(w) {
  if (w.market_price == null)
    return html`<span class="mk-price text-mut mk-price-open" title="${tRaw('wanted.price_open_hint')}">${tRaw('wanted.price_open')}</span>`;
  return html`<span class="mk-price-box"><span class="price-kind">${tRaw('wanted.market_price_of', { condition: conditionText(w.condition) })}</span><span class="price mk-price">${fmtN(w.market_price, w.currency || accountCurrency)}</span></span>`;
}

/** A list, not tiles: a wanted list is worked through, and the note matters as much as the image. */
/** @param {WantedRow} w */
function row(w) {
  // Image via imgUrl(), not thumbUrl() alone: thumbUrl() passes a foreign address through unchanged, the
  // browser would call the CDN directly, and the security policy blocked that.
  const img = wantedImage(w.image_local || w.image_url);

  // No name means: rb_sets doesn't know the set – the price paid for not keeping a second copy of the catalog data here.
  const title = w.name || w.set_number;
  // Without a name, the number is already the title — not again underneath. Plain text: html`` escapes.
  const sub = [
    w.name ? w.set_number : tRaw('wanted.unknown_short'),
    w.year ? String(w.year) : null,
    tRaw(w.condition === 'U' ? 'common.condition_used' : 'common.condition_new'),
  ]
    .filter(Boolean)
    .join(' · ');

  const alert = w.alarm
    ? html`<span class="mk-tag">
         ${ico(w.alarm.triggered ? 'alert' : 'clock')}
         ${tRaw(w.alarm.direction === 'above' ? 'detail.alert_above' : 'detail.alert_below')}
         ${fmtN(Number(w.alarm.threshold), accountCurrency)}
       </span>`
    : '';

  // "Do I already have this?" is the question that comes up right away in the list — and it means the
  // whole HOUSEHOLD: for the grandfather, "I have it" also means "the grandson has it".
  const already = w.owned ? html`<span class="mk-tag mk-tag-ok">${tRaw('wanted.owned')}</span>` : '';

  // The row shows the market price, not "Add to gallery": taking it into the collection still happens in
  // the detail, where quantity, price and condition are asked for anyway.
  const price = marketPrice(w);

  // A share's guest gets rows without an account: the key then names none.
  const arg = `${w.set_number}|${w.condition}|${w.user_id ?? ''}`;
  const k = tileName(2);
  // A share's guest reads the row: no delete corner and no key for it.
  const remove = isGuest()
    ? ''
    : html`<div class="ca"><span class="delbtn" data-click="stopDeleteWantedItem"${genuine()} aria-hidden="true" data-arg="${arg}"
           data-key-hint="${tRaw('tile.delete_key')}" title="${tRaw('wanted.remove')}">${TRASH_ICON_SVG}</span></div>`;
  return html`
    <div class="mk-row" tabindex="0" role="button"${k.attr}${isGuest() ? '' : html` aria-keyshortcuts="Delete"`} data-click="openWantedDetail" data-arg="${arg}">
      ${remove}
      ${img}
      <div class="mk-text">
        <div class="mk-title">${title}</div>
        <div class="mk-sub"${k.part(0)}>${sub}</div>
      </div>
      <div class="mk-right"${k.part(1)}>
        ${alert}${already}${price}
      </div>
    </div>`;
}

/** Like galleryParams(), without a page (no paging) and without a location; filtered on the server. */
function wantedParams() {
  const p = new URLSearchParams();
  const q = G('mks')?.value?.trim();
  if (q) p.set('search', q);
  const c = G('mkcond')?.value;
  if (c) p.set('condition', c);
  const so = G('mksort')?.value;
  if (so) p.set('sort', so);
  addScopeParam(p, 'wanted');
  return p.toString();
}

/** Clear search and condition; the sort order is not a filter and stays. */
function resetWantedFilter() {
  if (G('mks')) G('mks').value = '';
  if (G('mkcond')) G('mkcond').value = '';
  loadWanted();
}

// Page by page after the server's cursor (a share's guest by number), drawn through a window: a long
// wishlist no longer arrives in one answer and one wall of rows.
const WANTED_PAGE_SIZE = 100;
const wantedPages = viewState(() => ({
  /** The next page's cursor: '' before the first, null after the last. @type {string | null} */
  cursor: /** @type {string | null} */ (''),
  page: 0,
  total: 0,
  done: false,
  loading: false,
  /** @type {import('../../components/windowed-rows.js').Windowed | null} */
  window: null,
  /** @type {IntersectionObserver | null} */
  observer: null,
}));
const wantedGuard = loadGuard();

/** Filters plus the page to fetch. */
function wantedPageParams() {
  const p = new URLSearchParams(wantedParams());
  if (isGuest()) p.set('page', String(wantedPages.page + 1));
  else p.set('cursor', wantedPages.cursor ?? '');
  p.set('page_size', String(WANTED_PAGE_SIZE));
  return p.toString();
}

/** One page more; the first one draws the list, later ones join its window.
 * @param {boolean} first */
async function loadWantedPage(first) {
  if (wantedPages.loading || wantedPages.done) return;
  wantedPages.loading = true;
  const target = G('mk-list');
  // The question mark lives here, not in wantedParams(): frontend-api-paths reads the path from this line.
  const d = await wantedGuard.whenCurrent(
    api('GET', `/v2/wanted?${wantedPageParams()}`, null, { signal: wantedGuard.signal() }),
  );
  if (d === undefined || !target) return;
  wantedPages.loading = false;
  const box = /** @type {HTMLDetailsElement | null} */ (document.getElementById('mk-box'));
  if (frameFailed(target, d, { again: 'loadWanted', keep: !first || wantedList.items.length > 0 })) {
    // The open form pushed the error message below the fold.
    if (box && !box.dataset.decided) box.open = false;
    return;
  }
  adoptWantedPage(d, first);
  if (!first && wantedPages.window?.connected()) wantedPages.window.grow(wantedList.items.length);
  else drawWanted(box);
  watchWantedEnd();
}

/**
 * @param {import('../../../../frontend-types/api').ApiSuccess<'GET', '/v2/wanted'>} d @param {boolean} first
 */
function adoptWantedPage(d, first) {
  const batch = d.item || [];
  wantedPages.page++;
  wantedPages.total = d.total ?? wantedPages.total;
  wantedList.items = first ? batch : wantedList.items.concat(batch);
  wantedPageEnd(batch.length, 'next_cursor' in d ? d.next_cursor : null);
}

/** A guest pages by count; an account by cursor, until none follows.
 * @param {number} found @param {string | null | undefined} next */
function wantedPageEnd(found, next) {
  if (isGuest()) {
    wantedPages.done = found < WANTED_PAGE_SIZE;
    return;
  }
  wantedPages.cursor = next ?? null;
  if (wantedPages.cursor === null) wantedPages.done = true;
}

/** @param {HTMLDetailsElement | null} box */
function drawWanted(box) {
  const target = G('mk-list');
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
  const filter = new URLSearchParams(wantedParams());
  filter.delete('sort');
  const filtered = !!filter.toString();
  const total = Math.max(wantedPages.total, items.length);
  if (filtered) reportHits(items.length ? tRaw('match.wanted', { n: total }) : noHitsText());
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
      if (G('tab-wanted')?.classList.contains('active'))
        showListPosition('mk-position', a, b, Math.max(wantedPages.total, wantedList.items.length));
    },
  });
}

/** The next page loads before the end comes into view. */
function watchWantedEnd() {
  const end = G('mk-sentinel');
  if (!end || wantedPages.observer || typeof IntersectionObserver !== 'function') return;
  wantedPages.observer = new IntersectionObserver(
    es => {
      if (es.some(e => e.isIntersecting) && G('tab-wanted')?.classList.contains('active')) loadWantedPage(false);
    },
    { rootMargin: '600px' },
  );
  wantedPages.observer.observe(end);
}

/** Load and draw the list. */
async function loadWanted() {
  const target = G('mk-list');
  if (!target) return;
  wantedGuard.start();
  wantedPages.cursor = '';
  wantedPages.page = 0;
  wantedPages.total = 0;
  wantedPages.done = false;
  wantedPages.loading = false;
  // An error state also carries .empty-state; it steps aside for the skeleton, otherwise a retry looked like the old error.
  if (!wantedList.items.length && !target.querySelector('.mk-row, .empty-state:not(.error-state)'))
    frameLoading(target, { kind: 'rows', count: 4 });
  await loadWantedPage(true);
}

/** "Nothing found", with the search text when there is one. */
// The same name search as "Set hinzufügen": two entry points for a set should accept the same input.
const wantedNumber = G('mk-num');
const wantedSuggest = G('mk-num-list');
if (wantedNumber && wantedSuggest) attachSetSuggest(wantedNumber, wantedSuggest);

const noHitsText = (q = G('mks')?.value.trim()) =>
  q ? tRaw('common.no_hits', { query: q }) : tRaw('wanted.no_results');
/** @param {boolean} filtered */
function wantedEmpty(filtered) {
  if (filtered) return emptyState({ ico: 'search', title: noHitsText(), button: resetButton('wanted') });
  return emptyState({
    ico: 'wanted',
    title: tRaw('wanted.empty'),
    text: tRaw('wanted.empty_hint'),
    button: { text: tRaw('wanted.first'), click: 'focusField', arg: 'mk-num', kind: 'bs' },
  });
}

/**
 * From the tab's own form — "just like sets": the same fields in the same order as the gallery's box.
 */
async function addWantedItem() {
  const num = (G('mk-num')?.value || '').trim();
  if (!setNumberFieldValid('mk-num', num)) return;
  const release = buttonBusy(G('mk-add'));
  try {
    const d = await api('POST', '/v2/wanted', {
      set_number: num,
      condition: G('mk-cond')?.value || 'N',
      owner_user_id: selectedOwner('mk-owner'),
    });
    if (!d?.success) {
      showError(d);
      return;
    }
    // "was already on it" is not an error message, but not a new addition either — anyone who clicks the
    // same button twice should see the difference.
    await wantedAddedToast(d.was_new, num);
    G('mk-num').value = '';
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
  const sn = G('cat-modal')?.dataset.setNumber;
  if (!sn) return;
  const condition = G('cat-m-cond')?.value === 'U' ? 'U' : 'N';
  const owner = selectedOwner('cat-m-owner');
  const release = buttonBusy(G('cat-m-wish'));
  try {
    const d = await api('POST', '/v2/wanted', { set_number: sn, condition, owner_user_id: owner });
    if (!d.success) {
      showError(d);
      return;
    }

    // The alert is its own request: it lives in price_alerts, the same table as in the set detail – no second source of truth.
    const threshold = readAmount(G('cat-m-alert-val')?.value);
    const alert =
      threshold != null && threshold > 0
        ? await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/alert`, {
            direction: G('cat-m-alert-dir')?.value || 'below',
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
      ? tRaw('wanted.added_already_da', { n: owned.quantity || 1 })
      : tRaw(isNew ? 'wanted.added' : 'wanted.already'),
    'success',
  );
}

// Search debounced (250 ms like the gallery and parts), otherwise one request per keystroke. The `?.`
// guard because this file is also loaded in tests without a DOM.
G('mks')?.addEventListener('input', () => {
  clearTimeout(G('mks')._t);
  G('mks')._t = setTimeout(loadWanted, 250);
});

/**
 * Read a wanted list in from a CSV, like importFigsCsv(): both evaluate the same server response
 * (the server's CSV import response) and use the same texts — a second version of the same message would drift apart.
 */
async function importWantedCsv() {
  const owner = selectedOwner('mk-owner');
  const status = G('mk-status');
  const d = await uploadCsv({
    field: 'mk-csv-file',
    path: '/v2/wanted/import/csv',
    fields: owner ? { owner_user_id: String(owner) } : {},
    after: loadWanted,
    show: l => {
      if (status) status.textContent = l ? tRaw('import.running') : '';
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
