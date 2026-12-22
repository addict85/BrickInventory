// Its own part (main.js): the page's markup first, so the fields exist when this module runs.
import './markup.js';
import { emit } from '../../core/events.js';
import { genuine, registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { ico, byId, setHtml } from '../../generic/dom.js';
import { responseError, fieldError } from '../../generic/form.js';
import { toast, showError } from '../../generic/messages.js';
import { html } from '../../core/escaping.js';
import { deleteFinal } from '../../components/deletion.js';
import { loadLocationDefault } from '../../components/account-locations.js';
import { loadLocations } from '../../components/detail-fields.js';
import { registerView } from '../../core/view-hooks.js';
import { background } from '../../generic/error-capture.js';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
// Settings, storage locations section: the pool of locations the detail fields pick from; create, rename,
// set as default, delete.

/** Minifigs count on their own, or "18 part types" would sometimes hide 6 figures. Occupied disables
 * delete beforehand with the reason.
 * @param {{ sets?: unknown, parts?: unknown, minifigs?: unknown } | undefined} occ */
function occupancyOf(occ) {
  if (!occ) return { how: tText('storage.unused'), occupied: false };
  const sets = Number(occ.sets) || 0,
    parts = Number(occ.parts) || 0,
    minifigs = Number(occ.minifigs) || 0;
  const how = [
    tText('storage.used.sets', { n: sets }),
    tText('storage.used.parts', { n: parts }),
    tText('storage.used.minifigs', { n: minifigs }),
  ]
    .filter(x => !x.startsWith('0 '))
    .join(', ');
  return { how, occupied: sets + parts + minifigs > 0 };
}

/**
 * @param {{ id: number, name: string }} o
 * @param {Parameters<typeof occupancyOf>[0]} occ
 * @param {number | null} defaultId
 */
function locationRow(o, occ, defaultId) {
  const { how, occupied } = occupancyOf(occ);
  return html`<div class="contents">
<span class="location-field location-cell"><input type="text" id="location-${o.id}" maxlength="60" value="${o.name}" aria-label="${tText('storage.rename', { name: o.name })}"
       data-change="renameLocation" data-arg="${o.id}" data-val="1" data-counter class="location-input" /></span>
<span class="location-used location-cell location-cell-gap location-cell-used"><span class="location-badge${occ ? '' : ' location-free'}">${how}</span>${o.id === defaultId ? html`<span class="rb ra location-preset">${tText('storage.preset')}</span>` : ''}</span>
<span class="location-cell location-cell-gap"><button class="btn btn-secondary location-icon" data-click="toggleLocationDefault" data-arg="${o.id}"
        data-arg2="${o.id === defaultId ? 1 : 0}"
        title="${tText(o.id === defaultId ? 'storage.default_is' : 'storage.default_set')}"
        aria-label="${tText(o.id === defaultId ? 'storage.default_is' : 'storage.default_set')}"
        aria-pressed="${o.id === defaultId ? 'true' : 'false'}">${ico(o.id === defaultId ? 'star-full' : 'star')}</button></span>
<span class="location-cell location-cell-gap"><button class="btn btn-secondary location-icon" data-click="deleteLocation"${genuine()} data-arg="${o.id}"
        aria-label="${tText('common.delete')}: ${o.name}${occupied ? ` (${tText('storage.first_move_items', { like: how })})` : ''}" title="${occupied ? tText('storage.first_move_items', { like: how }) : tText('common.delete')}"
        data-arg2="${o.name}"${occupied ? ' disabled' : ''}>${ico('delete')}</button></span>
    </div>`;
}

/**
 * Our own locations, with their occupancy.
 * @internal the settings test drives it through moduleWindow()
 */
export async function loadLocationManagement() {
  const el = byId('storage-list');
  if (!el) return;
  // `locations` says what can be chosen, `storage` what is in there; without it a refused delete came from nowhere.
  if (!el.childElementCount) frameLoading(el, { kind: 'rows', count: 3 });
  const [v, b] = await Promise.all([api('GET', '/v2/storage/locations'), api('GET', '/v2/storage?accounts=own')]);
  if (frameFailed(el, v, { again: 'loadLocationManagement', keep: !el.querySelector('.skeleton-list') })) return;
  // A new or renamed location shows up right away in the collection form's selects.
  background(loadLocations(), 'storage-locations:loadLocations');
  const occupancy = new Map((b?.locations || []).map(o => [o.location, o]));
  const locations = v.locations || [];
  if (!locations.length) {
    frameEmpty(el, { ico: 'location', titleKey: 'storage.empty', compact: true });
    return;
  }
  // Feature request: being able to set a storage location as the default in settings, with a star icon.
  const defaultId = v.preset?.id ?? null;
  // Rows are display:contents so all share the list's columns; the divider sits on each cell so it runs
  // unbroken at the row's height.
  setHtml(
    el,
    html`${html`<div class="text-small space-bottom-6">`}${html`${tText('storage.default_hint')}</div>`}${html`<div class="location-grid location-table">`}${locations.map(
      o => locationRow(o, occupancy.get(o.name), defaultId),
    )}${html`</div>`}`,
  );
}

async function createLocation() {
  const field = byId('storage-new');
  const name = String(field?.value || '').trim();
  if (!name) {
    fieldError('storage-new', tText('storage.name_missing'));
    return;
  }
  const d = await api('POST', '/v2/storage/locations', { name });
  if (!d?.success) {
    responseError(
      d,
      { storage_empty: 'storage-new', storage_too_long: 'storage-new', storage_duplicate: 'storage-new' },
      tText('settings.error'),
    );
    return;
  }
  field.value = '';
  await loadLocationManagement();
}

/**
 * Enter in the input field creates it — the same gesture as everywhere else in the tree. The field
 * carries no data-arg, so the dispatcher passes the event first.
 * @param {KeyboardEvent} ev
 */
function locationKeydown(ev) {
  if (ev?.key === 'Enter') {
    ev.preventDefault();
    createLocation();
  }
}

/**
 * @param {string} id
 * @param {string} value
 */
async function renameLocation(id, value) {
  const name = String(value || '').trim();
  // Empty does not delete when renaming (a slip, and delete has its own button), unlike at the set.
  if (!name) {
    fieldError(`location-${id}`, tText('storage.name_missing'));
    return;
  }
  const d = await api('PUT', `/v2/storage/locations/${encodeURIComponent(id)}`, { name });
  if (!d?.success) {
    responseError(
      d,
      { storage_too_long: `location-${id}`, storage_duplicate: `location-${id}` },
      tText('settings.error'),
    );
    // A refusal of the name stays at the field for correcting; anything else restores the stored names.
    if (!byId(`location-${id}`)?.hasAttribute('aria-invalid')) await loadLocationManagement();
    return;
  }
  toast(tText('storage.renamed', { name }), 'success');
  await loadLocationManagement();
  // The assignments moved along with it (renamed on the server) — the gallery would otherwise keep
  // showing the old name.
  emit('collectionLoad');
}

/**
 * Toggle the star. ★/☆ differ in shape, not in color, and carry title and aria-pressed. A second click on
 * the same star turns the default off — a separate button for that would be too much.
 * @param {string} id
 * @param {string} was
 */
async function toggleLocationDefault(id, was) {
  const d = await api('PUT', '/v2/storage/default', { id: String(was) === '1' ? null : parseInt(id, 10) });
  if (!d?.success) {
    showError(d);
    return;
  }
  await loadLocationManagement();
  // The open collection forms would show the old state until a reload.
  loadLocationDefault();
}

/**
 * @param {string} id
 * @param {string} name
 */
async function deleteLocation(id, name) {
  const d = await deleteFinal({
    title: tText('storage.delete_title'),
    text: `${name} — ${tText('storage.delete_text')}`,
    icon: 'location',
    request: () => api('DELETE', `/v2/storage/locations/${encodeURIComponent(id)}`),
  });
  if (d) await loadLocationManagement();
}

// Names below are registry-exposed (index.html/connection.js/tests) — kept unchanged.
registerActions({
  loadLocationManagement,
  createLocation,
  locationKeydown,
  renameLocation,
  deleteLocation,
  toggleLocationDefault,
});

registerView('locations', { open: loadLocationManagement });
