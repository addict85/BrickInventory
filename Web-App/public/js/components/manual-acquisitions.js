// The purchases of a captured part or figure in the shared acquisition dialog (#acq-modal, as for
// sets): list, edit, delete, with market rows and table reloaded after each write.
import { emit } from '../core/events.js';
import { genuine, registerActions } from '../core/registry.js';
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { ico, byId, setHtml } from '../generic/dom.js';
import { amountForField } from '../generic/format.js';
import { amountFromField, quantityFromField, purchaseDateValid } from '../generic/form.js';
import { toast, showError } from '../generic/messages.js';
import { loggedInAccount } from '../core/state.js';
import { deleteFinal } from './deletion.js';
import { deletedWithUndo } from './trash.js';
import { acqSummary, summaryMan } from './purchase-price-display.js';
import { renderMarketRows } from './charts.js';
import {
  acquisition,
  saved,
  setWithFocus,
  isoTag,
  dateField,
  savedBrand,
  showSaved,
  purchaseDeleteText,
} from './entry-state.js';
import { closeAcqModal } from './purchase-dialogs.js';
import { closeManDetail, manualItem, manualMinifigs, manualParts } from './manual-items.js';
import { jumpTo } from '../core/targets.js';
import { reportTo } from '../generic/error-capture.js';
/** @typedef {import('../../../frontend-types/contract').AcquisitionTotals} AcquisitionTotals */
/** @typedef {import('../../../frontend-types/contract').Acquisition} Acquisition */

/** @param {string} type @param {string} id */
const entryName = (type, id) =>
  (type === 'fig'
    ? manualMinifigs().find(f => f.fig_number === id)?.fig_name
    : manualParts().find(p => p.part_number === id)?.part_name) || id;

// Opens the shared acquisition-editing dialog for manual parts and minifigs
function openManAcqModal() {
  if (!manualItem.current) return;
  const { type, id, colorId } = manualItem.current;
  byId('acq-modal-tit').textContent = tText('detail.edit_prices');
  byId('acq-modal-sub').textContent = entryName(type, id);
  setHtml(byId('acq-modal-body'), html`<div class="text-medium">${tText('common.loading')}</div>`);
  byId('man-detail-modal').classList.remove('open');
  saved.clear();
  byId('acq-modal').classList.add('open');
  // Closing leads back to this dialog instead of to the set.
  acquisition.sn = null;
  const mi = manualItem.current;
  acquisition.back = () => {
    if (mi.type === 'fig') emit('figsChanged');
    else emit('manualPartsChanged');
    jumpTo('manualDetail', mi.type, mi.id, mi.colorId);
  };
  loadManAcqModal(type, id, colorId);
}

/**
 * @param {string} type
 * @param {string} id
 * @param {number} colorId
 */
async function loadManAcqModal(type, id, colorId) {
  const url =
    type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/acquisitions`
      : `/v2/parts/${encodeURIComponent(id)}/${colorId}/acquisitions`;
  const ad = await api('GET', url);
  // Same as in the set dialog: without the member list and without owner_user_id, the owner picker
  // would not know what it stands on.
  if (!acquisition.members.length) {
    const hm = await api('GET', '/v2/sets/household-members');
    acquisition.members = hm?.members || [];
  }
  acquisition.owner = ad?.owner_user_id ?? loggedInAccount?.id ?? null;
  renderManAcqBody(type, id, colorId, ad?.acquisitions || [], ad?.totals);
}

/**
 * @param {string} type
 * @param {string} id
 * @param {number} colorId
 * @param {Acquisition[]} acqs
 * @param {AcquisitionTotals | undefined} totals
 */
export function renderManAcqBody(type, id, colorId, acqs, totals) {
  acquisition.list = acqs;
  // Same table builder, with save and delete per kind
  if (!acqs.length) {
    setHtml(byId('acq-modal-body'), html`<div class="text-3-mut pad-y-05">—</div>`);
    return;
  }
  let markup = html`<div class="tw"><table class="dt acq-table" aria-label="${tText('detail.purchase_price')}">
    <thead><tr>
      <th>${tText('detail.qty')}</th><th>${tText('detail.added')}</th>
      <th>${tText('common.condition')}</th>
      <th class="number">${tText('figs.price_label')}</th>
      ${acquisition.members.length > 1 ? html`<th>${tText('household.owner')}</th>` : ''}
      <th><span class="vh">${tText('common.actions')}</span></th>
    </tr></thead><tbody>`;

  acqs.forEach(a => {
    const dateIso = isoTag(a.created_at);
    const t_ = type,
      i_ = id,
      c_ = colorId,
      ai_ = a.id;
    const args = html`data-arg="${t_}" data-arg2="${i_}" data-arg3="${c_}" data-arg4="${ai_}"`;
    markup = html`${markup}${html`<tr id="acq-row-${ai_}">
      <td>
        <input class="acq-field acq-quantity" id="acq-quantity-${ai_}" inputmode="numeric" type="number" min="1" value="${a.quantity}" aria-label="${tText('detail.qty')}"
          data-blur="manAcqSave" ${args} data-arg5="qty" data-val="1"
          data-keydown="blurOnEnter" />
      </td>
      <td>${dateField(html`id="acq-date-field-${ai_}" data-change="manAcqSave" ${args} data-arg5="date" data-val="1"`, dateIso, `acq-date-${ai_}`)}</td>
      <td>
        <select class="acq-field" aria-label="${tText('common.condition')}" data-change="manAcqSave" ${args} data-arg5="cond" data-val="1">
          <option value="N" ${a.condition !== 'U' ? 'selected' : ''}>${tText('common.condition_new')}</option>
          <option value="U" ${a.condition === 'U' ? 'selected' : ''}>${tText('common.condition_used')}</option>
        </select>
      </td>
      <td class="number">
        <input class="acq-field acq-price" id="acq-price-${ai_}" type="text" inputmode="decimal" autocomplete="off" value="${amountForField(a.unit_price)}" aria-label="${tText('detail.purchase_price')}"
          data-blur="manAcqSave" ${args} data-arg5="price" data-val="1"
          data-keydown="blurOnEnter" />
      </td>
      ${
        acquisition.members.length > 1
          ? html`<td>
        <select class="acq-field" aria-label="${tText('household.owner')}" data-change="manAcqSave" ${args} data-arg5="owner" data-val="1">
          ${acquisition.members.map(m => html`<option value="${m.id}"${m.id === (a.owner_user_id ?? acquisition.owner) ? ' selected' : ''}>${m.username}</option>`)}
        </select>
      </td>`
          : ''
      }
      <td class="acq-action">
        ${savedBrand(ai_)}
        <button class="acq-delete" data-click="manAcqDelete"${genuine()} ${args}
          title="${tText('gallery.delete.title')}" aria-label="${tText('gallery.delete.title')}">${ico('delete')}</button>
      </td>
    </tr>`}`;
  });

  markup = html`${markup}${html`</tbody></table></div>`}`;
  markup = html`${markup}${acqSummary(totals)}`;
  setWithFocus(byId('acq-modal-body'), markup);
}

/** The request body for one field; null if the field's value is not valid (the field says why).
 * @param {string} acqId @param {string} field @param {string} value */
function manAcqBody(acqId, field, value) {
  /** @type {{ unit_price?: number | null, quantity?: number, date?: string, condition?: string, owner_user_id?: number }} */
  const body = {};
  if (field === 'price') {
    const price = amountFromField(`acq-price-${acqId}`);
    if (!price.ok) return null;
    body.unit_price = price.value;
  } else if (field === 'qty') {
    const quantity = quantityFromField(`acq-quantity-${acqId}`);
    if (!quantity.ok) return null;
    body.quantity = quantity.value;
  } else if (field === 'date') {
    if (!purchaseDateValid(`acq-date-field-${acqId}`)) return null;
    body.date = value;
  } else if (field === 'owner') {
    // An owner change moves exactly this acquisition row; no from_user_id, the server reads the sender from it.
    body.owner_user_id = parseInt(value, 10);
  } else body.condition = value;
  return body;
}

/** @param {string} type */
const reloadManualTable = type => emit(type === 'fig' ? 'figsChanged' : 'manualPartsChanged');

/** Reload market-price rows: when a purchase price is recorded for the first time in a condition, a
 * new row appears for it. */
function reloadManMarketRows() {
  const mi = manualItem.current;
  if (!mi) return;
  const u =
    mi.type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(mi.id)}/price-history`
      : `/v2/parts/${encodeURIComponent(mi.id)}/${mi.colorId || 0}/price-history`;
  api('GET', u)
    .then(ph => renderMarketRows(ph, 'man-market-rows'))
    .catch(reportTo('manual-acquisitions'));
}

/**
 * @param {string} type @param {string} id @param {number} colorId @param {string} acqId @param {string} field
 * @param {string} value @returns {Promise<boolean>} whether the market rows are to be reloaded
 */
async function manAcqWrite(type, id, colorId, acqId, field, value) {
  const body = manAcqBody(acqId, field, value);
  if (!body) return false;
  const url =
    type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/acquisitions/${acqId}`
      : `/v2/parts/${encodeURIComponent(id)}/${colorId}/acquisitions/${acqId}`;
  const d = await api('PUT', url, body);
  if (!d?.success) {
    showError(d);
    if (field === 'date' || field === 'owner') await loadManAcqModal(type, id, colorId);
    return false;
  }
  showSaved(acqId);
  if (field === 'owner') {
    // After this almost nothing on screen still matches: quantities, totals, owner badges. Easier to
    // reload than to update four spots by hand.
    toast(tText('household.owner_moved_manual'), 'success');
    // Without this, closing would lead back into the detail, which no longer matches either.
    acquisition.back = null;
    closeAcqModal();
    closeManDetail();
    reloadManualTable(type);
    return false;
  }
  // Reload the dialog on price (fetched market price), quantity (a new row is possible) or date (ordering)
  if ((field === 'price' && (value === '' || value === null)) || field === 'qty' || field === 'date') {
    await loadManAcqModal(type, id, colorId);
  }
  // Always refresh the tile so the badge and price match
  reloadManualTable(type);
  return true;
}

/**
 * @param {string} type
 * @param {string} id
 * @param {number} colorId
 * @param {string} acqId
 * @param {string} field
 * @param {string} value
 */
async function manAcqSave(type, id, colorId, acqId, field, value) {
  try {
    if (!(await manAcqWrite(type, id, colorId, acqId, field, value))) return;
  } catch (e) {
    console.error('[manAcqSave]', e);
    showError(null);
  }
  reloadManMarketRows();
}

/**
 * @param {string} type
 * @param {string} id
 * @param {number} colorId
 * @param {string} acqId
 */
async function manAcqDelete(type, id, colorId, acqId) {
  const delUrl =
    type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/acquisitions/${acqId}`
      : `/v2/parts/${encodeURIComponent(id)}/${colorId}/acquisitions/${acqId}`;
  const listUrl =
    type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/acquisitions`
      : `/v2/parts/${encodeURIComponent(id)}/${colorId}/acquisitions`;
  const d = await deleteFinal({
    title: tText('acq.delete_title'),
    text: purchaseDeleteText(acqId, entryName(type, id)),
    icon: 'delete',
    request: () => api('DELETE', delUrl),
  });
  if (!d) return;
  if (d.trash?.length) deletedWithUndo(tText(type === 'fig' ? 'figs.deleted' : 'parts.deleted'), d);
  reloadManualTable(type);
  emit('financesLoad');
  // Update the quantity field in the detail dialog
  const qEl = byId('man-det-qty');
  if (qEl && d.new_quantity !== undefined) qEl.value = d.new_quantity;
  const ad = await api('GET', listUrl);
  // Only an empty list closes the dialog, not an error while reloading.
  if (!ad?.success) {
    showError(ad);
    return;
  }
  const acqs = ad.acquisitions || [];
  // Refresh the summary in the detail dialog
  const sumEl = byId('man-acq-summary');
  if (sumEl) setHtml(sumEl, summaryMan(acqs, type, id, colorId));
  if (!acqs.length) {
    // Nothing of the entry is left: its dialogs close instead of leading back to it.
    acquisition.back = null;
    closeAcqModal();
    closeManDetail();
    return;
  }
  renderManAcqBody(type, id, colorId, acqs, ad.totals);
}

registerActions({ manAcqDelete, manAcqSave, openManAcqModal });
