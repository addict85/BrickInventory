// Fields shared by the detail dialogs (set, wishlist, part), below the views so they behave the same.
import { registerActions } from '../core/registry.js';
import { html, joinHtml } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { byId, setHtml } from '../generic/dom.js';
import { collator } from '../generic/format.js';
import { reportAtField, showError } from '../generic/messages.js';
import { gallerySets, openSet } from '../core/state.js';
import { setOpenSet } from '../core/state-store.js';
import { scopeQuery, LOCATION_VIEWS, locationMode, setLocationMode } from './account-filter.js';
import { tText } from '../../i18n.js';
import { viewState } from '../core/view-state.js';
import { subscribe } from '../core/events.js';

/**
 * Save a set's storage location when the field is left, like the quantity next to it: a location is
 * typed, and saving per character left an intermediate state in the database for every letter.
 * @param {string} sn
 */
async function saveSetLocation(sn) {
  const el = byId('m-storage');
  if (!el) return;
  const d = await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/storage`, { storage: el.value });
  if (!d?.success) {
    showError(d);
    return;
  }
  // The list behind carries the place too; without the update the tile kept the old one.
  const entry = (gallerySets || []).find(x => x.set_number === sn);
  if (entry) entry.storage = d.storage ?? null;
  if (openSet && openSet.set_number === sn) openSet.storage = d.storage ?? null;
  reportAtField(el);
  await loadLocations();
}

/**
 * "New place" is recognized by an attribute, not by an agreed value: any invented value can be
 * typed in as a storage location by someone.
 */
const LOCATION_NEW_BRAND = html`data-new="1"`;

const isNewEntry = (/** @type {Pick<HTMLSelectElement, 'selectedOptions'> | null | undefined} */ sel) =>
  sel?.selectedOptions?.[0]?.dataset?.new === '1';

const detailFieldsState = viewState(() => ({
  /** @type {string[]} */
  locations: [],
  /** Whether `locations` is in order yet (places()). */
  sorted: true,
  /** The accounts whose storage locations are up for choice when capturing; set by loading the household. @type {number[]} */
  stockAccounts: [],
  /** The places in use, for the filter of a view mounted later. @type {import('../../../frontend-types/contract').Storage[] | null} */
  used: null,
}));

/** Place names in the browser's order, as localeCompare sorted them. @param {string} a @param {string} b */
const byName = (a, b) => collator().compare(a, b);

/** The stock in order, sorted when a field first shows it: the first collator is a long task on a phone,
 * and the views that load the stock at their start show no place yet. */
function places() {
  if (!detailFieldsState.sorted) detailFieldsState.locations.sort(byName);
  detailFieldsState.sorted = true;
  return detailFieldsState.locations;
}

/**
 * The dialog is open before the places arrive; without the update its first display was empty.
 * @param {unknown[] | null | undefined} names
 */
function setLocationStock(names) {
  detailFieldsState.locations = [...new Set((names || []).filter(Boolean).map(String))];
  detailFieldsState.sorted = false;
  for (const sel of /** @type {NodeListOf<HTMLSelectElement>} */ (
    document.querySelectorAll('select[data-place-selection]')
  )) {
    // At "new place" the selection stays, or it would jump away while typing.
    const wasNew = isNewEntry(sel);
    const before = sel.value;
    setHtml(sel, locationOptions(before));
    if (wasNew) sel.selectedIndex = sel.options.length - 1;
    else if ([...sel.options].some(o => o.value === before)) sel.value = before;
  }
}

/**
 * @param {string} value
 */
function locationOptions(value) {
  const known = places().includes(value);
  return [
    html`<option value="">${tText('detail.storage_none')}</option>`,
    // A place just typed in is not in the stock yet; without it the display jumps back to "—".
    ...(value && !known ? [html`<option value="${value}" selected>${value}</option>`] : []),
    ...places().map(o => html`<option value="${o}"${o === value ? ' selected' : ''}>${o}</option>`),
    // ALWAYS last: setLocationStock() picks it up via options.length - 1.
    html`<option value="" ${LOCATION_NEW_BRAND}>${tText('detail.storage_new')}</option>`,
  ];
}

/**
 * A select that accepts new values (a datalist did not open); saving stays with the text field.
 * @param {string} id the text field (m-storage, setitem-storage); the select gets "-sel" appended
 * @param {string | null | undefined} value current storage location, or empty
 * @param {import('../core/escaping.js').SafeHtml | ''} [attrs] further attributes for the text field, from html``
 */
export function locationBlock(id, value, attrs = '') {
  const place = String(value || '');
  return html`
      <select id="${id}-sel" class="alert-field" aria-label="${tText('detail.storage')}" data-place-selection="1"
              data-change="locationSelected" data-arg="${id}">${locationOptions(place)}</select>
      <input type="text" id="${id}" class="alert-field" maxlength="60" aria-label="${tText('detail.storage')}" hidden
             placeholder="${tText('detail.storage_ph')}" value="${place}"
             data-blur="locationTyped" ${attrs} />
    `;
}

/**
 * Chosen from the list — or "new place".
 * @param {string} id identifier of the text field; the selection is called id + "-sel".
 */
function locationSelected(id) {
  const sel = byId(`${id}-sel`),
    field = byId(id);
  if (!sel || !field) return;
  if (isNewEntry(sel)) {
    // Clear, show, focus: whoever chooses "new place" wants to type — not delete the old name first.
    field.value = '';
    field.hidden = false;
    field.focus();
    return;
  }
  field.hidden = true;
  field.value = sel.value;
  // A value set by code fires no change event; through actions.js it reaches the saving handler.
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * The field's change event has saved already; only the select is updated.
 * @this {HTMLInputElement}
 */
function locationTyped() {
  const sel = byId(`${this?.id}-sel`);
  if (!sel) return;
  const place = String(this.value || '').trim();
  if (!places().includes(place) && place) detailFieldsState.locations = [...places(), place].sort(byName);
  setHtml(sel, locationOptions(place));
  sel.value = place;
  if (place) this.hidden = true;
}

/**
 * The place selection in the detail is the OWNER's stock: for the grandchild's set the grandchild's shelves are
 * up for choice. A datalist allows choosing and typing something new at the same time.
 * @param {({ id: number } | number)[] | null | undefined} owner
 */
export async function loadLocationSelection(owner) {
  const dl = byId('locations');
  if (!dl) return;
  const ids = (owner || [])
    .map((/** @type {{ id: number } | number} */ o) => (typeof o === 'number' ? o : (o?.id ?? o)))
    .filter(n => Number.isFinite(Number(n)));
  const question = ids.length ? '?owner=' + encodeURIComponent(ids.join(',')) : '';
  const d = await api('GET', `/v2/storage/locations${question}`);
  if (!d?.success) return;
  setHtml(
    dl,
    (d.locations || []).map(o => html`<option value="${o.name}"></option>`),
  );
  // The same list feeds the select field in the detail (locationBlock).
  setLocationStock((d.locations || []).map(o => o.name));
}

/**
 * Every place is a choice, even an empty one; the filters show only occupied places.
 * @param {number[]} [accounts] household accounts; without a value the most recently named ones
 * @returns {Promise<string | null>} the name of the account's preselected place ('' for none), null without an answer
 */
export async function loadLocations(accounts) {
  if (accounts) detailFieldsState.stockAccounts = accounts;
  const question =
    detailFieldsState.stockAccounts.length > 1
      ? '?owner=' + encodeURIComponent(detailFieldsState.stockAccounts.join(','))
      : '';
  const [supply, used] = await Promise.all([
    api('GET', `/v2/storage/locations${question}`),
    api('GET', `/v2/storage${scopeQuery('gallery')}`),
  ]);
  if (supply?.success) {
    const names = (supply.locations || []).map(o => o.name);
    const dl = byId('locations');
    if (dl)
      setHtml(
        dl,
        [...new Set(names)].map(n => html`<option value="${n}"></option>`),
      );
    setLocationStock(names);
  }
  if (used?.success) {
    detailFieldsState.used = used.locations || [];
    initStorageSelects(detailFieldsState.used);
  }
  return supply?.success ? supply.preset?.name || '' : null;
}

// A view mounted after the places arrived gets the same filter as the views before it.
subscribe('templateMounted', () => {
  if (detailFieldsState.used) initStorageSelects(detailFieldsState.used);
});

/**
 * For one copy "−" would delete; the button stays reachable and says where that is done.
 * @param {number} [quantity] new value; without it only align the button with the field
 */
export function setQuantitiesField(quantity) {
  const field = byId('m-qty'),
    minus = byId('m-qty-dec');
  if (!field) return;
  if (quantity !== undefined) field.value = String(quantity);
  if (!minus) return;
  const last = (parseInt(field.value, 10) || 1) <= 1;
  minus.setAttribute('aria-disabled', String(last));
  minus.title = last ? tText('detail.qty_last') : '';
  if (last) minus.setAttribute('aria-describedby', 'm-qty-last');
  else minus.removeAttribute('aria-describedby');
}

// Here, because the purchase price dialog below in the import graph closes it too.
export function closeModal() {
  byId('set-modal').classList.remove('open');
  setOpenSet(null);
}

registerActions({
  closeModal,
  saveSetLocation,
  locationSelected,
  locationTyped,
});

/**
 * Fill the storage location filters. Without places they stay hidden: a choice with only "all" answers nothing —
 * the same rule as for the account filter.
 * @param {import('../../../frontend-types/contract').Storage[]} locations
 */
function initStorageSelects(locations) {
  // Long names shortened: a select field is as wide as its longest option; the full name is in the title.
  const short = (/** @type {string} */ s) => (s.length > 32 ? s.slice(0, 30) + '…' : s);
  const opts = joinHtml([
    html`<option value="">${tText('filter.storage_all')}</option>`,
    ...locations.map(
      o =>
        html`<option value="${o.location}"${o.location.length > 32 ? html` title="${o.location}"` : ''}>${short(o.location)}</option>`,
    ),
  ]);
  for (const view of LOCATION_VIEWS) {
    const el = byId('storage-' + view);
    if (!el) continue;
    if (!locations.length) {
      el.hidden = true;
      continue;
    }
    setHtml(el, opts);
    // A stored place that is empty now would label a filtered list with nothing.
    const saved = locationMode(view);
    el.value = [...el.options].some(o => o.value === saved) ? saved : '';
    if (el.value !== saved) setLocationMode(view, el.value);
    el.hidden = false;
  }
}
