// Manually captured parts and figures: the shared table, query and CSV-status helpers, and the
// last loaded lists with their writes. The minifigs and parts tabs, the item detail and the wanted
// XML all use them; a write announces itself ('figsChanged', 'manualPartsChanged') and the tab that
// shows the list reloads it, so no view imports another.
import { emit, subscribe } from './events.js';
import { genuine, registerActions } from './registry.js';
import { condBadges, ownerBadges, rowsButton } from './components.js';
import { colorName, t, tRaw } from '../i18n.js';
import { escHex, esc, html, rawHtml, joinHtml } from './escaping.js';
import { api } from './api.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from './images.js';
import { G, TRASH_ICON_SVG, activeTab, phoneWidth } from './dom.js';
import { fmtMoney } from './format.js';
import { toast, showError } from './messages.js';
import { addLocationParam, addScopeParam } from './account-filter.js';
import { deleteRestorable } from './deletion.js';
import { chooseOne } from './confirm-prompt.js';
import { accountCurrency } from './state.js';
import { viewState } from './view-state.js';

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
 * A manual entry as a write addresses it: kind, number, color, the CARD's owner and the version it was
 * loaded with. The owner matters in a household: without it the server wrote the caller's own row
 * while the foreign card was clicked (src/household/household.ts).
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
  if (index >= 0) list[index] = /** @type {any} */ ({ ...list[index], ...state });
}

/**
 * PUT or DELETE with the version the entry was loaded with (If-Match). When it was changed elsewhere
 * meanwhile (409 edit_conflict) the input stays where it is; the user loads the server state into the
 * form, overwrites it on the server's version, or cancels.
 * @param {EntryRef} ref
 * @param {'PUT' | 'DELETE'} method
 * @param {object | null} body
 * @param {(current: ManualPart | ManualMinifig) => unknown} [showServerState] puts the server state into the form
 * @returns {Promise<any>} the answer; null when the conflict ended in reload or cancel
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
    const d = /** @type {any} */ (await api(method, entryPath(ref), body, { headers }));
    if (d?.success && d.version) adoptState(ref, { version: d.version });
    if (d?.status !== 409 || d.code !== 'edit_conflict' || !d.current) return d;
    adoptState(ref, d.current);
    const choice = await chooseOne(tRaw('conflict.title'), tRaw('conflict.text'), 'conflict.continue', [
      { value: 'reload', text: tRaw('conflict.reload') },
      { value: 'overwrite', text: tRaw(method === 'DELETE' ? 'conflict.delete_anyway' : 'conflict.overwrite') },
    ]);
    if (choice === 'overwrite') {
      version = d.current.version;
      continue;
    }
    if (choice === 'reload') {
      await showServerState?.(d.current);
      emit(ref.type === 'fig' ? 'figsChanged' : 'manualPartsChanged');
    }
    return null;
  }
}

/** @param {string} figNumber @param {number|string} [owner] see deleteManualPart @param {EntryRef} [ref] with its version */
export async function deleteManualFig(figNumber, owner, ref) {
  const entry = ref ?? { type: 'fig', id: figNumber, colorId: 0, owner };
  const d = await deleteRestorable({
    request: () => writeEntry(entry, 'DELETE', null),
    message: tRaw('figs.deleted'),
    focus: `.man-tile[data-arg="fig"][data-arg2="${CSS.escape(figNumber)}"]`,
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
    toast(tRaw('settings.saved'), 'success');
    emit('figsChanged');
    if (activeTab() === 'finance') emit('financesLoad');
  } else showError(d);
  return !!d.success;
}

/**
 * @param {string} partNumber
 * @param {number} colorId
 * @param {number|string} [owner]  owner of the CARD. In the household the
 *   manual area shows the entries of all accounts with badge and trash;
 *   without this value the server always deleted the caller's row —
 *   the foreign card was clicked, the own one was gone, and the response said
 *   "success". Reasoning and measurement in src/household/household.ts.
 * @param {EntryRef} [ref] with its version
 */
export async function deleteManualPart(partNumber, colorId, owner, ref) {
  const entry = ref ?? { type: 'part', id: partNumber, colorId, owner };
  const d = await deleteRestorable({
    request: () => writeEntry(entry, 'DELETE', null),
    message: tRaw('parts.deleted'),
    focus: `.man-tile[data-arg="part"][data-arg2="${CSS.escape(partNumber)}"][data-arg3="${colorId || 0}"]`,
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
    toast(tRaw('settings.saved'), 'success');
    emit('manualPartsChanged');
    if (activeTab() === 'finance') emit('financesLoad');
  } else showError(d);
  return !!d.success;
}

/**
 * Hint when the purchase price comes from the other condition: BrickLink often lists only one. Adopt and
 * mark it, so that the fallback is neither invisible nor leaves the field empty. One helper for parts and
 * figures.
 * @param {string | null | undefined} state 'N' | 'U' | null — null means "nothing to say".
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
  const el = G(elId);
  if (!el) return;
  if (state === 'hide') {
    el.style.display = 'none';
    el.textContent = '';
    return;
  }
  /** @type {Record<string, string>} */
  const styles = {
    running: 'background:var(--b100);color:var(--b700)',
    success: 'background:var(--g100);color:var(--g700)',
    warn: 'background:var(--s100);color:var(--s600)',
    error: 'background:var(--r100);color:var(--r700)',
  };
  el.style.cssText = `display:block;font-size:var(--fs-3);margin-bottom:1rem;padding:.55rem .8rem;border-radius:8px;font-weight:600;${styles[state] || styles.running}`;
  el.textContent = msg;
}

/**
 * Query part of the manual lists: account filter AND search text. scopeQuery() alone let the search pass the
 * manual tiles by, although the filter bar stands above both lists. Filtering happens on the server.
 * @param {string} view     name of the scope ('parts' | 'minifigs')
 * @param {string} searchId  ID of the filter bar's search field
 */
export function manualQuery(view, searchId) {
  const p = new URLSearchParams();
  addScopeParam(p, view);
  // The storage location filter stands in the same bar and thus belongs to the same promise. It only exists
  // for gallery and parts (LOCATION_VIEWS in account-filter.js); for 'minifigs' addLocationParam appends nothing, and
  // that is why getManualMinifigs does not know it either.
  addLocationParam(p, view);
  const q = G(searchId)?.value?.trim();
  if (q) p.set('search', q);
  const s = p.toString();
  return s ? '?' + s : '';
}

/** @param {ManualPart | ManualMinifig} p @param {boolean} isPart */
function manualImageCell(p, isPart) {
  const imgSrc = imgUrl(thumbUrl(p.image_local || p.image_url) || p.image_local || p.image_url || '', true);
  const ph = isPart ? 'teil' : 'figur';
  return imgSrc
    ? imageTag({ src: imgSrc, alt: '', class: 'image-small', ph })
    : html`<span class="image-ph image-small" aria-hidden="true">${placeholderContent(ph)}</span>`;
}

/** For the part the trash carries (number, color, owner), for the figure (number, owner) — the same
 * order as on the tiles. @param {ManualPart | ManualMinifig} p @param {boolean} isPart @param {unknown} number */
function manualDeleteButton(p, isPart, number) {
  const deleteClick = isPart ? 'deleteManualPartStop' : 'deleteManualFigStop';
  const deleteTitle = tRaw(isPart ? 'parts.delete.title' : 'figs.delete');
  const deleteArgs = isPart
    ? `data-arg="${esc(number)}" data-arg2="${p.color_id || 0}" data-arg3="${p.user_id || ''}"`
    : `data-arg="${esc(number)}" data-arg2="${p.user_id || ''}"`;
  return html`<button class="delbtn" data-click="${deleteClick}"${genuine()} ${rawHtml(deleteArgs)} title="${deleteTitle}" aria-label="${deleteTitle}">${TRASH_ICON_SVG}</button>`;
}

/** @param {ManualPart | ManualMinifig} p @param {boolean} isPart @param {'part'|'fig'} kind */
function manualRow(p, isPart, kind) {
  const number = isPart ? p.part_number : p.fig_number;
  const blNumber = (isPart ? p.bl_part_number : p.bl_fig_number) || number;
  const name = isPart ? p.part_name : p.fig_name;
  const price = p.avg_purchase_price ?? p.unit_price ?? p.purchase_price;
  return html`<tr data-style="cursor:pointer" data-click="openManDetail" data-arg="${kind}" data-arg2="${number}" data-arg3="${isPart ? p.color_id || 0 : 0}">
    <td>${manualImageCell(p, isPart)}</td>
    <td>${rowsButton(
      { click: 'openManDetail', arg: kind, arg2: String(number), arg3: isPart ? Number(p.color_id) || 0 : 0 },
      html`<span data-style="font-family:var(--mono);font-size:var(--fs-1);color:var(--b600)" title="${number}">${blNumber}</span>`,
      tRaw('row.open', { name: name || number, nr: blNumber }),
    )}</td>
    <td data-style="max-width:200px">${name || '—'}</td>
    ${isPart ? html`<td><div data-style="display:flex;align-items:center;gap:5px">${p.color_hex ? html`<div class="color-dot" data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></div>` : ''}${colorName(/** @type {string | null | undefined} */ (p.color_name))}</div></td>` : ''}
    <td><span data-style="font-family:var(--mono);font-weight:600;color:var(--b700)">${p.quantity || 0}</span></td>
    <td>${condBadges(p, true)}</td>
    <td class="price">${fmtMoney(price, accountCurrency)}</td>
    <td data-style="font-size:var(--fs-1);color:var(--mut)">${p.storage || ''}</td>
    <td>${manualDeleteButton(p, isPart, number)}${ownerBadges(p)}</td>
  </tr>`;
}

/**
 * The manually captured items as a table: the view switch stands above both lists and must apply to
 * both. One function for parts and figures, so that the two tables do not drift apart.
 * @param {(ManualPart | ManualMinifig)[]} items  the entries from the respective cache.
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
    t('detail.storage'),
    '',
  ];
  const row = (/** @type {ManualPart | ManualMinifig} */ p) => manualRow(p, isPart, kind);
  return html`<div class="tw"><table class="dt" aria-label="${tRaw(isPart ? 'parts.manual_section' : 'finance.figs_section')}" data-style="font-size:var(--fs-2)"><thead><tr>${header.map(h => html`<th>${rawHtml(h)}</th>`)}</tr></thead><tbody>${joinHtml(items.map(row))}</tbody></table></div>`;
}

/**
 * Is the tab's switch set to "table"?
 * @param {string} id
 */
export function tablesView(id) {
  return G(id)?.value === 'table' && !phoneWidth();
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
  G('man-detail-modal').classList.remove('open');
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

registerActions({ saveManualFigBl, deleteManualFigStop, deleteManualPartStop });
