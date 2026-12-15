import { genuine, registerActions } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { html, joinHtml } from '../../core/escaping.js';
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
import { tileName, listLoadError, skeletonRows, uploadCsv } from '../../components/components.js';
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
/** @typedef {import('../../../../frontend-types/contract').WantedItem} WantedRow */

/**
 * One row.
 *
 * Deliberately a LIST, not a wall of tiles like the gallery: a wanted list is read and worked through,
 * not admired. The note ("gift for grandson") matters here as much as the image, and a tile would have
 * no room for it.
 */
/** @param {WantedRow} w */
function row(w) {
  // Image via imgUrl(), not thumbUrl() alone: thumbUrl() passes a foreign address through unchanged, the
  // browser would call the CDN directly, and the security policy blocked that.
  const raw = w.image_local || w.image_url;
  const img = raw
    ? imageTag({ src: imgUrl(thumbUrl(raw) || raw, 'only'), alt: '', class: 'image-56', ph: 'set' })
    : html`<span class="image-ph image-56" aria-hidden="true">${placeholderContent('set')}</span>`;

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
  const price =
    w.market_price != null
      ? html`<span class="mk-price-box"><span class="price-kind">${tRaw('wanted.market_price_of', { condition: conditionText(w.condition) })}</span><span class="price mk-price">${fmtN(w.market_price, w.currency || accountCurrency)}</span></span>`
      : html`<span class="mk-price text-mut mk-price-open" title="${tRaw('wanted.price_open_hint')}">${tRaw('wanted.price_open')}</span>`;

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
        <div class="mk-sub"${k.teil(0)}>${sub}</div>
      </div>
      <div class="mk-right"${k.teil(1)}>
        ${alert}${already}${price}
      </div>
    </div>`;
}

/**
 * Search, condition, sort and owner as request parameters, in the same shape as galleryParams() — without
 * a page (the list doesn't paginate) and without a storage location (a wanted item has none). Filtering
 * happens on the server.
 */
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

/** Load and draw the list. */
async function loadWanted() {
  const target = G('mk-list');
  if (!target) return;
  // The question mark lives here, not in wantedParams(): frontend-api-paths reads the path from this line.
  // An error state also carries .empty-state; it steps aside for the skeleton, otherwise a retry looked like the old error.
  if (!wantedList.items.length && !target.querySelector('.mk-row, .empty-state:not(.error-state)'))
    setHtml(target, skeletonRows(4, tRaw('common.loading')));
  const d = await api('GET', `/v2/wanted?${wantedParams()}`);
  const box = /** @type {HTMLDetailsElement | null} */ (document.getElementById('mk-box'));
  if (listLoadError(target, d, { again: 'loadWanted', keep: wantedList.items.length > 0 })) {
    // The open form pushed the error message below the fold.
    if (box && !box.dataset.decided) box.open = false;
    return;
  }
  wantedList.items = d.item || [];
  // Once per page load: collapsed on a phone with entries, so the list fits the first screen; after that
  // whatever the user chose stays.
  if (box && !box.dataset.decided) {
    box.dataset.decided = '1';
    box.open = !(wantedList.items.length && window.matchMedia?.('(max-width: 640px)').matches);
  }
  // Two empty-state messages: "No wanted items yet" says something about the list, "Nothing found" about
  // the filter — otherwise an unsuccessful search would look like a cleared list. Sorting doesn't count as a filter.
  const filter = new URLSearchParams(wantedParams());
  filter.delete('sort');
  const filtered = !!filter.toString();
  if (filtered)
    reportHits(wantedList.items.length ? tRaw('match.wanted', { n: wantedList.items.length }) : noHitsText());
  setHtml(target, wantedList.items.length ? joinHtml(wantedList.items.map(row)) : wantedEmpty(filtered));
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
 * Feedback after adding to the wanted list. If the set is already in the collection, the toast says so:
 * the "already have it" badge was otherwise only visible in the list.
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
 * Delete a wanted item from its row.
 *
 * Since 24.09 the row opens the detail view across its WHOLE area — back then because it no longer had a
 * button. Now it has one again, and that's exactly why it needs the same stop-wrapped form as the tiles
 * next to it.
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
