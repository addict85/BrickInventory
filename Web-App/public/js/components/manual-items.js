// Manual parts and figures, shared by their tabs, the item detail and the wanted XML. A write announces
// itself ('figsChanged', 'manualPartsChanged') and the showing tab reloads, so no view imports another.
import { emit, subscribe } from '../core/events.js';
import { genuine, registerActions } from '../core/registry.js';
import { condBadges, ownerBadges, rowsButton } from './components.js';
import { t, tText } from '../../i18n.js';
import { colorName, setPartSearch } from '../core/foreign-words.js';
import { escHex, html, joinHtml } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../generic/images.js';
import { byId, TRASH_ICON_SVG, activeTab, phoneWidth, queryAll } from '../generic/dom.js';
import { fmtMoney } from '../generic/format.js';
import { toast, showError } from '../generic/messages.js';
import { addLocationParam, addScopeParam } from './account-filter.js';
import { deleteRestorable } from './deletion.js';
import { chooseOne } from '../generic/confirm-prompt.js';
import { accountCurrency } from '../core/state.js';
import { viewState } from '../core/view-state.js';
import { isGuest } from '../core/share-mode.js';

const manualItemsState = viewState(() => ({
  /** @type {ManualMinifig[]} */
  manualFigsCache: [],
  /** @type {ManualPart[]} */
  manualPartsCache: [],
  /** The write still running per entry address. @type {Map<string, Promise<unknown>>} */
  writing: new Map(),
}));
/** The most recently loaded manually captured figures (read only). */
export function manualMinifigs() {
  return manualItemsState.manualFigsCache;
}
/** The most recently loaded manually captured parts (read only). */
export function manualParts() {
  return manualItemsState.manualPartsCache;
}

/** Set by the minifigs tab after loading. @param {ManualMinifig[]} list */
export function setManualMinifigs(list) {
  manualItemsState.manualFigsCache = list;
}

/** Set by the parts tab after loading. @param {ManualPart[]} list */
export function setManualParts(list) {
  manualItemsState.manualPartsCache = list;
}

/**
 * With the card's owner: without it the server wrote the caller's own row in a household.
 * @typedef {{ type: string, id: string, colorId: number, owner?: number | string, version?: string | null }} EntryRef
 */

/** @param {EntryRef} ref */
function entryPath(ref) {
  const owner = ref.owner ? `?owner=${encodeURIComponent(ref.owner)}` : '';
  return ref.type === 'fig'
    ? `/v2/minifigs/${encodeURIComponent(ref.id)}${owner}`
    : `/v2/parts/${encodeURIComponent(ref.id)}/${ref.colorId || 0}${owner}`;
}

/** The index of the entry in the loaded list; the owner only when the card names one. @param {EntryRef} ref */
function cachedIndex(ref) {
  /** @type {(ManualPart | ManualMinifig)[]} */
  const list = ref.type === 'fig' ? manualItemsState.manualFigsCache : manualItemsState.manualPartsCache;
  /** @param {ManualPart | ManualMinifig} e */
  const color = e => ('color_id' in e ? Number(e.color_id) || 0 : 0);
  const index = list.findIndex(
    e =>
      ('fig_number' in e ? e.fig_number : e.part_number) === ref.id &&
      (ref.type === 'fig' || color(e) === (ref.colorId || 0)) &&
      (!ref.owner || String(e.user_id) === String(ref.owner)),
  );
  return { list, index };
}

/** The list state follows every answer, so the next edit does not conflict with this one.
 * @param {EntryRef} ref @param {Partial<ManualPart | ManualMinifig>} state */
function adoptState(ref, state) {
  if (state.version) ref.version = state.version;
  const { list, index } = cachedIndex(ref);
  if (index >= 0) list[index] = Object.assign({ ...list[index] }, state);
}

/**
 * With If-Match: on a 409 the input stays, and the user reloads, overwrites or cancels.
 * @param {EntryRef} ref
 * @param {'PUT' | 'DELETE'} method
 * @param {object | null} body
 * @param {(current: ManualPart | ManualMinifig) => unknown} [showServerState] puts the server state into the form
 * @returns {ReturnType<typeof writeOnce>} the answer; null when the conflict ended in reload or cancel
 */
function writeEntry(ref, method, body, showServerState) {
  // One write per entry at a time: a quick second click waits for the first answer and goes out on its
  // version, instead of conflicting with its own first click.
  const { writing } = manualItemsState;
  const key = entryPath(ref);
  const run = (writing.get(key) ?? Promise.resolve()).then(() => writeOnce(ref, method, body, showServerState));
  const settled = run.catch(() => undefined);
  writing.set(key, settled);
  settled.then(() => writing.get(key) === settled && writing.delete(key));
  return run;
}

/** @param {EntryRef} ref @param {'PUT' | 'DELETE'} method @param {object | null} body
 * @param {(current: ManualPart | ManualMinifig) => unknown} [showServerState] */
async function writeOnce(ref, method, body, showServerState) {
  const { list, index } = cachedIndex(ref);
  let version = ref.version ?? (index >= 0 ? list[index].version : null) ?? null;
  for (;;) {
    const headers = version ? { 'If-Match': `"${version}"` } : undefined;
    const d = await api(method, entryPath(ref), body, { headers });
    if (d?.success && d.version) adoptState(ref, { version: d.version });
    if (d?.status !== 409 || d.code !== 'edit_conflict' || !d.current) return d;
    adoptState(ref, d.current);
    if (!(await overwriteAfterConflict(ref, method, d.current, showServerState))) return null;
    version = d.current.version;
  }
}

/**
 * Someone else changed the entry: overwrite with this version, or show theirs.
 * @param {EntryRef} ref @param {'PUT' | 'DELETE'} method @param {ManualPart | ManualMinifig} current
 * @param {((current: ManualPart | ManualMinifig) => unknown) | undefined} showServerState
 */
async function overwriteAfterConflict(ref, method, current, showServerState) {
  const choice = await chooseOne(tText('conflict.title'), tText('conflict.text'), 'conflict.continue', [
    { value: 'reload', text: tText('conflict.reload') },
    { value: 'overwrite', text: tText(method === 'DELETE' ? 'conflict.delete_anyway' : 'conflict.overwrite') },
  ]);
  if (choice === 'overwrite') return true;
  if (choice === 'reload') {
    await showServerState?.(current);
    emit(ref.type === 'fig' ? 'figsChanged' : 'manualPartsChanged');
  }
  return false;
}

/** @param {string} figNumber @param {number|string} [owner] see deleteManualPart @param {EntryRef} [ref] with its version */
export async function deleteManualFig(figNumber, owner, ref) {
  const entry = ref ?? { type: 'fig', id: figNumber, colorId: 0, owner };
  const d = await deleteRestorable({
    request: () => writeEntry(entry, 'DELETE', null),
    message: tText('figs.deleted'),
    focus: `.man-tile[data-arg="fig"][data-arg2="${CSS.escape(figNumber)}"] .tile-open`,
  });
  if (!d) return false;
  emit('figsChanged');
  return true;
}

/**
 * @param {string} figNumber @param {object} body @param {number | string} [owner] owner of the card — see deleteManualPart.
 * @param {EntryRef} [ref] the open entry, whose version follows the answer
 * @param {(current: ManualPart | ManualMinifig) => unknown} [showServerState] see writeEntry
 */
export async function updateManualFig(figNumber, body, owner, ref, showServerState) {
  const entry = ref ?? { type: 'fig', id: figNumber, colorId: 0, owner };
  const d = await writeEntry(entry, 'PUT', body, showServerState);
  if (d === null) return false;
  if (d.success) {
    toast(tText('settings.saved'), 'success');
    emit('figsChanged');
    if (activeTab() === 'finance') emit('financesLoad');
  } else showError(d);
  return !!d.success;
}

/**
 * @param {string} partNumber
 * @param {number} colorId
 * @param {number|string} [owner] owner of the card; without it the server deleted the caller's own row
 * @param {EntryRef} [ref] with its version
 */
export async function deleteManualPart(partNumber, colorId, owner, ref) {
  const entry = ref ?? { type: 'part', id: partNumber, colorId, owner };
  const d = await deleteRestorable({
    request: () => writeEntry(entry, 'DELETE', null),
    message: tText('parts.deleted'),
    focus: `.man-tile[data-arg="part"][data-arg2="${CSS.escape(partNumber)}"][data-arg3="${colorId || 0}"] .tile-open`,
  });
  if (!d) return false;
  emit('manualPartsChanged');
  return true;
}

/**
 * @param {number | string} [owner] owner of the card — see deleteManualPart.
 * @param {string} partNumber
 * @param {number} colorId
 * @param {object} body
 * @param {EntryRef} [ref] the open entry, whose version follows the answer
 * @param {(current: ManualPart | ManualMinifig) => unknown} [showServerState] see writeEntry
 */
export async function updateManualPart(partNumber, colorId, body, owner, ref, showServerState) {
  const entry = ref ?? { type: 'part', id: partNumber, colorId, owner };
  const d = await writeEntry(entry, 'PUT', body, showServerState);
  if (d === null) return false;
  if (d.success) {
    toast(tText('settings.saved'), 'success');
    emit('manualPartsChanged');
    if (activeTab() === 'finance') emit('financesLoad');
  } else showError(d);
  return !!d.success;
}

/**
 * BrickLink often lists only one condition: adopt the other's price and mark it.
 * @param {string | null | undefined} state 'N' | 'U' | null (nothing to say)
 */
export function priceOriginHint(state) {
  if (state !== 'N' && state !== 'U') return '';
  return t(state === 'N' ? 'price.from_other_condition_new' : 'price.from_other_condition_used');
}

// Persistent status/hint line for the CSV import (parts & minifigures)
/**
 * @param {string} elId
 * @param {string} state
 * @param {string} msg
 */
export function csvImportStatus(elId, state, msg) {
  const el = byId(elId);
  if (!el) return;
  if (state === 'hide') {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  // The colours per state live in styles.css (.csv-status[data-state]); an unknown state reads as running.
  el.dataset.state = ['success', 'warn', 'error'].includes(state) ? state : 'running';
  el.hidden = false;
  el.textContent = msg;
}

/**
 * The account filter and the search text; scopeQuery() alone let the search pass the manual tiles by.
 * @param {string} view name of the scope ('parts' | 'minifigs')
 * @param {string} searchId ID of the filter bar's search field
 */
export function manualQuery(view, searchId) {
  const p = new URLSearchParams();
  addScopeParam(p, view);
  // The location filter exists only for gallery and parts (LOCATION_VIEWS); for 'minifigs' nothing is added.
  addLocationParam(p, view);
  const q = byId(searchId)?.value?.trim();
  if (q && view === 'parts') setPartSearch(p, q);
  else if (q) p.set('search', q);
  const s = p.toString();
  return s ? '?' + s : '';
}

/** The parts per request once the unpaged answer reached the server's limit. */
const REST_PAGE = 500;

/**
 * Every manually captured part of the filter: tiles, sums and the detail need the whole list. The server cuts an
 * unpaged answer at 10,000 parts and names the total; the rest of a larger stock follows page by page.
 */
export async function fetchManualParts() {
  const query = manualQuery('parts', 'parts-search');
  const d = await api('GET', `/v2/parts/manual${query}`);
  if (!d.success) return null;
  const parts = d.parts || [];
  while (parts.length < d.total) {
    const page = Math.floor(parts.length / REST_PAGE) + 1;
    const next = await api('GET', `/v2/parts/manual${query || '?'}&page=${page}&page_size=${REST_PAGE}`);
    if (!next.success || !next.parts?.length) break;
    parts.push(...next.parts);
  }
  return parts;
}

/** @param {ManualPart | ManualMinifig} p @param {boolean} isPart */
function manualImageCell(p, isPart) {
  const imgSrc = imgUrl(thumbUrl(p.image_local || p.image_url) || p.image_local || p.image_url || '', true);
  const ph = isPart ? 'part' : 'minifig';
  return imgSrc
    ? imageTag({ src: imgSrc, alt: '', class: 'image-small', ph })
    : html`<span class="image-ph image-small" aria-hidden="true">${placeholderContent(ph)}</span>`;
}

/** For the part the trash carries (number, color, owner), for the figure (number, owner) — the same
 * order as on the tiles. @param {ManualPart | ManualMinifig} p @param {boolean} isPart @param {unknown} number */
function manualDeleteButton(p, isPart, number) {
  const deleteClick = isPart ? 'deleteManualPartStop' : 'deleteManualFigStop';
  const deleteTitle = tText(isPart ? 'parts.delete.title' : 'figs.delete');
  const deleteArgs = isPart
    ? html`data-arg="${number}" data-arg2="${p.color_id || 0}" data-arg3="${p.user_id || ''}"`
    : html`data-arg="${number}" data-arg2="${p.user_id || ''}"`;
  return html`<button class="delbtn" data-click="${deleteClick}"${genuine()} ${deleteArgs} title="${deleteTitle}" aria-label="${deleteTitle}">${TRASH_ICON_SVG}</button>`;
}

/** @param {ManualPart | ManualMinifig} p */
function colorCell(p) {
  const name = 'color_name' in p && typeof p.color_name === 'string' ? p.color_name : null;
  return html`<td><div class="inline-row-5">${p.color_hex ? html`<div class="color-dot" data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></div>` : ''}${colorName(name)}</div></td>`;
}

/** @param {ManualPart | ManualMinifig} p @param {boolean} isPart @param {'part'|'fig'} kind */
function manualRow(p, isPart, kind) {
  const number = isPart ? p.part_number : p.fig_number;
  const blNumber = (isPart ? p.bl_part_number : p.bl_fig_number) || number;
  const name = isPart ? p.part_name : p.fig_name;
  const price = p.avg_purchase_price ?? p.unit_price ?? p.purchase_price;
  return html`<tr class="cursor-pointer" data-click="openManDetail" data-arg="${kind}" data-arg2="${number}" data-arg3="${isPart ? p.color_id || 0 : 0}">
    <td>${manualImageCell(p, isPart)}</td>
    <td>${rowsButton(
      { click: 'openManDetail', arg: kind, arg2: String(number), arg3: isPart ? Number(p.color_id) || 0 : 0 },
      html`<span class="item-number-small" title="${number}">${blNumber}</span>`,
      tText('row.open', { name: name || number, nr: blNumber }),
    )}</td>
    <td class="max-200">${name || '—'}</td>
    ${isPart ? colorCell(p) : ''}
    <td><span class="item-number">${p.quantity || 0}</span></td>
    <td>${condBadges(p, true)}</td>
    <td class="price">${fmtMoney(price, accountCurrency)}</td>
    ${isGuest() ? '' : html`<td class="text-small">${p.storage || ''}</td><td>${manualDeleteButton(p, isPart, number)}${ownerBadges(p)}</td>`}
  </tr>`;
}

/**
 * One table function for parts and figures, so the two do not drift apart.
 * @param {(ManualPart | ManualMinifig)[]} items the entries from the respective cache
 * @param {'part'|'fig'} kind
 */
export function manualTable(items, kind) {
  const isPart = kind === 'part';
  const header = [
    t('col.image_th'),
    isPart ? t('col.part_nr') : t('col.number'),
    t('col.name'),
    ...(isPart ? [t('col.color')] : []),
    t('detail.qty'),
    t('common.condition'),
    t('detail.purchase_price'),
    // Where it is kept and the delete button: the owner's, never a share's guest's.
    ...(isGuest() ? [] : [t('detail.storage'), '']),
  ];
  const row = (/** @type {ManualPart | ManualMinifig} */ p) => manualRow(p, isPart, kind);
  return html`<div class="tw"><table class="dt fs-2" aria-label="${tText(isPart ? 'parts.manual_section' : 'finance.figs_section')}"><thead><tr>${header.map(h => html`<th>${h}</th>`)}</tr></thead><tbody>${joinHtml(items.map(row))}</tbody></table></div>`;
}

/**
 * Is the tab's switch set to "table"?
 * @param {string} id
 */
export function tablesView(id) {
  return byId(id)?.value === 'table' && !phoneWidth();
}

/** The captured item whose detail dialog is open (its card's owner included); null when closed. */
export const manualItem = {
  /** @type {(EntryRef & { owner?: number }) | null} */
  current: null,
};
// Another dialog is taking over: the state of the item dialog no longer applies.
subscribe('itemDialogTakenOver', () => {
  manualItem.current = null;
});

export function closeManDetail() {
  byId('man-detail-modal').classList.remove('open');
  manualItem.current = null;
}

// owner: the card's owner. Without it the server would write into the caller's row instead of the one
// shown — see openManDetail.
/**
 * @param {string} id
 * @param {string} owner
 * @this {HTMLInputElement}
 */
function saveManualFigBl(id, owner) {
  const open = manualItem.current?.type === 'fig' && manualItem.current.id === id ? manualItem.current : undefined;
  updateManualFig(id, { bl_fig_number: this.value.trim() || null }, owner, open, current => {
    this.value = 'bl_fig_number' in current ? String(current.bl_fig_number || '') : '';
  });
}

/**
 * Deletion from a tile, with stopPropagation: the tile itself has a data-click, and without stopping it
 * the trash would also open the dialog behind the delete confirmation.
 * @param {string} n
 * @param {string} owner
 * @param {Event | undefined} ev
 */
function deleteManualFigStop(n, owner, ev) {
  ev?.stopPropagation();
  deleteManualFig(n, owner);
}

/**
 * @param {string} partNumber
 * @param {string} colorId Arrives as a string from data-arg2
 * @param {string} owner
 * @param {Event} ev
 */
function deleteManualPartStop(partNumber, colorId, owner, ev) {
  ev?.stopPropagation();
  deleteManualPart(partNumber, parseInt(colorId, 10) || 0, owner);
}

/**
 * View choice cards/table for parts and minifigures: the same buttons as for the sets. The value still lives
 * in the (hidden) select field on which the load and draw logic depends.
 * @param {string} id
 * @param {string} value
 */
function chooseView(id, value) {
  const field = byId(id);
  if (!field || field.value === value) return;
  field.value = value;
  queryAll(`[data-click="chooseView"][data-arg="${id}"]`).forEach(b => {
    const on = b.dataset.arg2 === value;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

registerActions({ saveManualFigBl, deleteManualFigStop, deleteManualPartStop, chooseView });
