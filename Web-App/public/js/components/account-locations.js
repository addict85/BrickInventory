// Account and storage location fields from one source, so all forms show the same list.
import { api } from '../generic/api.js';
import { earlyHousehold } from '../generic/early-requests.js';
import { byId, setHtml } from '../generic/dom.js';
import { SCOPE_VIEWS, scopeMode, setScopeMode } from './account-filter.js';
import { loadLocations, locationBlock } from './detail-fields.js';
import { tText } from '../../i18n.js';
import { html, joinHtml } from '../core/escaping.js';
import { subscribe } from '../core/events.js';
import { background } from '../generic/error-capture.js';
import { viewState } from '../core/view-state.js';
/** @typedef {import('../../../frontend-types/contract').HouseholdMember} HouseholdMember */

/**
 * Hidden without sub-accounts: a filter with one possible answer is no choice.
 * @param {HouseholdMember[]} members
 */
function initScopeSelects(members) {
  const isMain = members.length > 1;
  // All, own, then each sub-account; the server still understands accounts=subs from older apps.
  const subs = members.filter(m => !m.is_self);
  const opts = joinHtml([
    html`<option value="all">${tText('household.scope_all')}</option>`,
    html`<option value="own">${tText('household.scope_own')}</option>`,
    ...subs.map(m => html`<option value="${m.id}">${m.username}</option>`),
  ]);

  for (const view of SCOPE_VIEWS) fillScopeSelect(view, isMain, opts);

  for (const view of ['gallery', 'parts', 'minifigs']) collectionSubtitle(view);

  // The parts list's "include sub-accounts" follows the same rule, from the same response.
  const subsBox = byId('pl-stock-subs-box');
  if (!subsBox) return;
  subsBox.hidden = !isMain;
  // Unchecked without sub-accounts, or the choice would stay active invisibly.
  const cb = isMain ? null : byId('pl-stock-subs');
  if (cb) cb.checked = false;
}

/**
 * @param {string} view
 * @param {boolean} isMain
 * @param {import('../core/escaping.js').SafeHtml} opts
 */
function fillScopeSelect(view, isMain, opts) {
  const el = byId('scope-' + view);
  if (!el) return;
  el.hidden = !isMain;
  if (!isMain) return;
  setHtml(el, opts);
  // A stored choice may point to an unlinked account; then "all" instead of an empty selection.
  const saved = scopeMode(view);
  el.value = [...el.options].some(o => o.value === saved) ? saved : 'all';
  if (el.value !== saved) setScopeMode(view, el.value);
}

/** Own and household subtitle per view of the collection. */
const SUBTITLES = {
  gallery: ['gallery.subtitle', 'gallery.subtitle_household'],
  parts: ['parts.subtitle', 'parts.subtitle_household'],
  minifigs: ['figs.subtitle', 'figs.subtitle_household'],
};

/** With "all accounts" the page counts foreign inventory, so the subtitle says so; the title stays fixed.
 * @param {string} view */
export function collectionSubtitle(view) {
  const el = byId(view + '-sub'),
    choice = byId('scope-' + view);
  if (!el) return;
  const keys = SUBTITLES[/** @type {keyof typeof SUBTITLES} */ (view)];
  if (!keys) return;
  const household = !!choice && !choice.hidden && choice.value === 'all';
  // Whole keys, not built ones: scripts/checks/check-locale-texts.js finds them as used.
  const key = household ? keys[1] : keys[0];
  el.setAttribute('data-i18n', key);
  el.textContent = tText(key);
}

const accountLocationsState = viewState(() => ({
  /**
   * Remembered because the wishlist detail builds its rows long after loadHouseholdMembers().
   * @type {HouseholdMember[]}
   */
  household: [],
  /** The storage location preselected for a new capture (the star in the settings); empty: none. */
  locationDefault: '',
}));

/** The remembered accounts. Empty as long as no response has arrived yet. */
export function householdAccounts() {
  return accountLocationsState.household;
}

/** Only in a household: with one entry the selection stays hidden. */
export async function loadHouseholdMembers() {
  const d = await earlyHousehold();
  const members = d?.members || [];
  accountLocationsState.household = members;
  // The same response decides about the account filter: more than one account means a main account with sub-accounts.
  initScopeSelects(members);
  // One call fills the filter selects and the shared <datalist>, so both show the same state.
  const locations = background(loadLocations(members.map(m => m.id)), 'account-locations:loadLocations');
  // The preselected location for the capture fields, see loadLocationDefault().
  background(loadLocationDefault(), 'account-locations:loadLocationDefault');
  drawAccountSelection(members);
  drawLocationFields();
  // Only with the places is the filter row settled (storage location selection); startup waits for it.
  await locations;
}

/**
 * All five capture paths (set, part, figure, catalog, wishlist) get the same account selection: capturing something for
 * a child should work the same everywhere. A choice that was made stays when redrawing.
 * @param {HouseholdMember[]} members
 */
function drawAccountSelection(members) {
  const markup = joinHtml(
    members.map(
      m =>
        html`<option value="${m.id}"${m.is_self ? ' selected' : ''}>${m.username}${m.is_self ? html`${' '}${tText('household.me')}` : ''}</option>`,
    ),
  );
  for (const id of ['add-owner', 'ap-owner', 'af-owner', 'cat-m-owner', 'mk-owner']) {
    const box = byId(`${id}-box`),
      sel = byId(id);
    if (!box || !sel) continue;
    if (members.length < 2) {
      box.hidden = true;
      continue;
    }
    const before = sel.value;
    setHtml(sel, markup);
    if (before && [...sel.querySelectorAll('option')].some(o => o.value === before)) sel.value = before;
    box.hidden = false;
  }
}

// A page or dialog mounted later (generic/templates.js) gets the same choices as the ones before it.
subscribe('templateMounted', () => {
  if (!accountLocationsState.household.length) return;
  initScopeSelects(accountLocationsState.household);
  drawAccountSelection(accountLocationsState.household);
  drawLocationFields();
});

// Generated selects carry the language they were built in; redraw them on a change, keeping the choice.
subscribe('languageChanged', () => {
  if (!accountLocationsState.household.length) return;
  initScopeSelects(accountLocationsState.household);
  drawAccountSelection(accountLocationsState.household);
  background(loadLocations(), 'account-locations:loadLocations');
});

/** The location fields of the five capture paths, drawn once; with the account selection, since both
 * wait for the household. */
const ACQUISITION_LOCATION_FIELDS = ['add-storage', 'ap-storage', 'af-storage', 'cat-m-storage', 'mk-take-storage'];

/**
 * Redraw a storage location field of a capture path.
 * @param {string} id
 * @param {string} value
 */
function drawLocationField(id, value) {
  const slot = byId(`${id}-slot`);
  if (!slot) return;
  setHtml(slot, locationBlock(id, value));
  // The controls are created here, so a `for=` would dangle in the markup; aria-labelledby names both,
  // select and text field, because they are the same field.
  for (const el of slot.children) el.setAttribute('aria-labelledby', `${id}-label`);
  slot.dataset.drawn = '1';
}

function drawLocationFields() {
  for (const id of ACQUISITION_LOCATION_FIELDS) {
    const slot = byId(`${id}-slot`);
    // Only once: a second pass would throw away a choice already made.
    if (!slot || slot.dataset.drawn === '1') continue;
    drawLocationField(id, accountLocationsState.locationDefault);
  }
}

/** The default comes with the stock and fills only a still empty field, so a choice made meanwhile stays. */
export async function loadLocationDefault() {
  const d = await api('GET', '/v2/storage/locations');
  if (!d?.success) return;
  accountLocationsState.locationDefault = d.preset?.name || '';
  if (!accountLocationsState.locationDefault) return;
  for (const id of ACQUISITION_LOCATION_FIELDS) {
    if (!(byId(id)?.value || '').trim()) drawLocationField(id, accountLocationsState.locationDefault);
  }
}

/**
 * A place from before would look like a default, so only the default is shown; drawn, not set, so
 * select and text field agree.
 * @param {string} id
 */
export function emptyLocationField(id) {
  if (byId(`${id}-slot`)) {
    drawLocationField(id, accountLocationsState.locationDefault);
    return;
  }
  // A form without a slot keeps the old path instead of crashing.
  const field = byId(id),
    sel = byId(`${id}-sel`);
  if (field) {
    field.value = accountLocationsState.locationDefault;
    field.hidden = true;
  }
  if (sel) sel.selectedIndex = 0;
}

/**
 * The chosen storage location, `''` if none is there — never undefined: a cleared field means "no place", a
 * missing key "take the default", and the server only inserts the default in the second case.
 * @param {string} id
 */
export function selectedStorage(id) {
  return (byId(id)?.value || '').trim();
}

/**
 * A form's chosen target account — undefined as long as there is none.
 * @param {string} selectId
 */
export function selectedOwner(selectId) {
  const box = byId(`${selectId}-box`),
    sel = byId(selectId);
  if (!box || box.hidden || !sel?.value) return undefined;
  return parseInt(sel.value, 10);
}
