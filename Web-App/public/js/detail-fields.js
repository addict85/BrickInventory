// Fields shared by several detail dialogs: storage location (select with new entry), price alert and
// closing the set dialog. Lives below the views, so that set detail, wishlist and part detail use them
// the same way.
import { registerActions } from './registry.js';
import { html, rawHtml } from './escaping.js';
import { api } from './api.js';
import { G, setHtml } from './dom.js';
import { reportAtField, showError } from './messages.js';
import { gallerySets, openSet, setOpenSet } from './state.js';
import { scopeQuery, LOCATION_VIEWS, locationMode, setLocationMode } from './account-filter.js';
import { tRaw } from '../i18n.js';
import { viewState } from './view-state.js';

/**
 * Save a set's storage location.
 *
 * ── Why on leaving the field and not on key press ───────────────────────────
 *
 * Like the quantity next to it (`autosaveSet`): a storage location is typed, not chosen. Saving per character
 * produced six requests for "Box 3" and left five intermediate states in the database along the way.
 * @param {string} sn
 */
export async function saveSetLocation(sn) {
  const el = G('m-storage');
  if (!el) return;
  const d = await api('PUT', `/v2/sets/${encodeURIComponent(sn)}/storage`, { storage: el.value });
  if (!d?.success) {
    showError(d);
    return;
  }
  // The list in the background carries the place as well — without updating it the tile showed the old one until
  // someone reloads.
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
  /** The accounts whose storage locations are up for choice when capturing; set by loading the household. @type {number[]} */
  stockAccounts: [],
}));

/**
 * Remember the stock and update already drawn select fields.
 *
 * The places come over the network, but the dialog is already there. Without updating, the first display showed
 * an empty selection — and that is exactly when one looks.
 * @param {unknown[] | null | undefined} names
 */
export function setLocationStock(names) {
  detailFieldsState.locations = [...new Set((names || []).filter(Boolean).map(String))].sort((a, b) =>
    a.localeCompare(b),
  );
  for (const sel of /** @type {NodeListOf<HTMLSelectElement>} */ (
    document.querySelectorAll('select[data-place-selection]')
  )) {
    // If the selection is currently at "new place", it should stay there — otherwise it would jump away from someone
    // while typing.
    const warNew = isNewEntry(sel);
    const before = sel.value;
    setHtml(sel, locationOptions(before));
    if (warNew) sel.selectedIndex = sel.options.length - 1;
    else if ([...sel.options].some(o => o.value === before)) sel.value = before;
  }
}

/**
 * @param {string} value
 */
function locationOptions(value) {
  const known = detailFieldsState.locations.includes(value);
  return [
    html`<option value="">${tRaw('detail.storage_none')}</option>`,
    // A place the stock does not know (yet) — e.g. because it was only just typed in — must still
    // be there, otherwise the display would jump back to "—".
    ...(value && !known ? [html`<option value="${value}" selected>${value}</option>`] : []),
    ...detailFieldsState.locations.map(o => html`<option value="${o}"${o === value ? ' selected' : ''}>${o}</option>`),
    // ALWAYS last: setLocationStock() picks it up via options.length - 1.
    html`<option value="" ${LOCATION_NEW_BRAND}>${tRaw('detail.storage_new')}</option>`,
  ];
}

/**
 * The storage location as a selection that also accepts new values: a datalist looked like a text field and did not
 * open. Saving still goes via the text field, so that the saving rule exists only once.
 * @param {string} id  identifier of the text field (m-storage, setitem-storage); the
 *   selection gets the same one with the suffix "-sel".
 * @param {string | null | undefined} value  current storage location, or empty.
 * @param {string} [attrs]  further attributes for the text field (data-change, data-part, …).
 */
export function locationBlock(id, value, attrs = '') {
  const place = String(value || '');
  return html`
      <select id="${id}-sel" class="alert-field" aria-label="${tRaw('detail.storage')}" data-place-selection="1"
              data-change="locationSelected" data-arg="${id}">${locationOptions(place)}</select>
      <input type="text" id="${id}" class="alert-field" maxlength="60" aria-label="${tRaw('detail.storage')}" data-style="display:none"
             placeholder="${tRaw('detail.storage_ph')}" value="${place}"
             data-blur="locationTyped" ${rawHtml(attrs)} />
    `;
}

/**
 * Chosen from the list — or "new place".
 * @param {string} id identifier of the text field; the selection is called id + "-sel".
 */
export function locationSelected(id) {
  const sel = G(`${id}-sel`),
    field = G(id);
  if (!sel || !field) return;
  if (isNewEntry(sel)) {
    // Clear, show, focus: whoever chooses "new place" wants to type — not delete the old name first.
    field.value = '';
    field.style.display = '';
    field.focus();
    return;
  }
  field.style.display = 'none';
  field.value = sel.value;
  // The change event by hand: a programmatically set value triggers none. Via the
  // event delegation (actions.js) it lands at exactly the handler that also saves an input made by
  // hand.
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * A new place has been typed completely. The field's change event has already saved; here only the
 * selection next to it is updated. `this` is the field (the dispatcher calls with the element as receiver).
 * @this {HTMLInputElement}
 */
export function locationTyped() {
  const sel = G(`${this?.id}-sel`);
  if (!sel) return;
  const place = String(this.value || '').trim();
  if (!detailFieldsState.locations.includes(place) && place)
    detailFieldsState.locations = [...detailFieldsState.locations, place].sort((a, b) => a.localeCompare(b));
  setHtml(sel, locationOptions(place));
  sel.value = place;
  if (place) this.style.display = 'none';
}

/**
 * The place selection in the detail is the OWNER's stock: for the grandchild's set the grandchild's shelves are
 * up for choice. A datalist allows choosing and typing something new at the same time.
 * @param {({ id: number } | number)[] | null | undefined} owner
 */
export async function loadLocationSelection(owner) {
  const dl = G('locations');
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
 * The whole stock is up for choice (/v2/storage/locations), even a new, empty place; the filters only show
 * occupied places (/v2/storage), because an empty place would find nothing there.
 * @param {number[]} [accounts] household accounts; without a value the most recently named ones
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
    const dl = G('locations');
    if (dl)
      setHtml(
        dl,
        [...new Set(names)].map(n => html`<option value="${n}"></option>`),
      );
    setLocationStock(names);
  }
  if (used?.success) initStorageSelects(used.locations || []);
}

/**
 * The quantity field in the set detail including "−": for one copy "−" would be deletion; the button stays reachable
 * and says where that is done. Here, because the purchase price dialog updates the quantity too.
 * @param {number} [quantity] new value; without it only align the button with the field
 */
export function setQuantitiesField(quantity) {
  const field = G('m-qty'),
    minus = G('m-qty-dec');
  if (!field) return;
  if (quantity !== undefined) field.value = String(quantity);
  if (!minus) return;
  const last = (parseInt(field.value, 10) || 1) <= 1;
  minus.setAttribute('aria-disabled', String(last));
  minus.title = last ? tRaw('detail.qty_last') : '';
  if (last) minus.setAttribute('aria-describedby', 'm-qty-last');
  else minus.removeAttribute('aria-describedby');
}

// Here and not in the set detail: the purchase price dialog closes it too, and that one lies below in the import
// graph.
export function closeModal() {
  G('set-modal').classList.remove('open');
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
 * @param {import('../../frontend-types/contract').Storage[]} locations
 */
export function initStorageSelects(locations) {
  // Long names shortened: a select field is as wide as its longest option; the full name is in the title.
  const short = (/** @type {string} */ s) => (s.length > 32 ? s.slice(0, 30) + '…' : s);
  const opts = [
    html`<option value="">${tRaw('filter.storage_all')}</option>`,
    ...locations.map(
      o =>
        html`<option value="${o.location}"${o.location.length > 32 ? html` title="${o.location}"` : ''}>${short(o.location)}</option>`,
    ),
  ].join('');
  for (const view of LOCATION_VIEWS) {
    const el = G('storage-' + view);
    if (!el) continue;
    if (!locations.length) {
      el.style.display = 'none';
      continue;
    }
    setHtml(el, rawHtml(opts));
    // If the stored choice points to a place that has since become empty, an empty label would otherwise state here
    // above a filtered list — the same trap as with the account filter.
    const saved = locationMode(view);
    el.value = [...el.options].some(o => o.value === saved) ? saved : '';
    if (el.value !== saved) setLocationMode(view, el.value);
    el.style.display = '';
  }
}
