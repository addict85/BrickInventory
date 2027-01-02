import { emit } from '../core/events.js';
import { genuine, registerActions } from '../core/registry.js';
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { ico, byId, setHtml } from '../generic/dom.js';
import { amountForField, counted } from '../generic/format.js';
import { amountFromField, quantityFromField, purchaseDateValid } from '../generic/form.js';
import { toast, showError } from '../generic/messages.js';
import { accountCurrency, loggedInAccount, openSet } from '../core/state.js';
import { closeModal, setQuantitiesField } from './detail-fields.js';
import { deleteFinal } from './deletion.js';
import { deletedWithUndo } from './trash.js';
import { acqSummary, sumsText, convertedText, summary } from './purchase-price-display.js';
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
import { reportTo } from '../generic/error-capture.js';
import { frameFailed } from './view-frame.js';
// Purchase price modal and detail window for manual entries: both are capture, not administration, and
// therefore do not belong in admin.js.
/** @typedef {import('../../../frontend-types/contract').HouseholdMember} Account */
/** @typedef {import('../../../frontend-types/contract').AcquisitionTotals} AcquisitionSum */
/** @typedef {import('../../../frontend-types/contract').Acquisition} Acquisition */

// ── PURCHASE PRICE MODAL ────────────────────────────────────────────────────
/**
 * @param {string} sn
 */
export function openAcqModal(sn) {
  acquisition.sn = sn;
  // Header
  byId('acq-modal-tit').textContent = tText('detail.purchase_price');
  byId('acq-modal-sub').textContent = sn + (openSet?.name ? ' — ' + openSet.name : '');
  setHtml(byId('acq-modal-body'), html`<div class="text-medium">${tText('common.loading')}</div>`);
  byId('set-modal').classList.remove('open');
  saved.clear();
  byId('acq-modal').classList.add('open');
  loadAcqModal(sn);
}

// A click on the background closes via closeAcqModal(), the only version with the return logic
// for set and manual entry.
byId('acq-modal').addEventListener('click', e => e.target === e.currentTarget && closeAcqModal());

/**
 * Update the sum after every save: until reopening it stayed at the old value.
 * @param {string} sn
 */
async function refreshSum(sn) {
  const ad = await api('GET', `/v2/sets/${sn}/acquisitions`);
  if (!ad?.success || acquisition.sn !== sn) return;
  const price = byId('acq-total-price'),
    quantity = byId('acq-total-qty');
  if (price) price.textContent = sumsText(ad.totals);
  if (quantity) quantity.textContent = String(ad.totals?.quantity ?? 0);
  const hint = byId('acq-sum-hint');
  if (hint) {
    hint.hidden = !ad.totals?.without_rate;
    hint.textContent = ad.totals?.without_rate ? tText('acq.without_rate', { n: ad.totals.without_rate }) : '';
  }
  for (const a of ad.acquisitions || []) {
    const um = byId(`acq-um-${a.id}`);
    if (um) um.textContent = convertedText(a, ad.totals);
  }
}

/**
 * @param {string} sn
 */
async function loadAcqModal(sn) {
  const ad = await api('GET', `/v2/sets/${sn}/acquisitions`);
  // A read error is not an empty list, so no "—" as if there were no acquisition.
  if (acquisition.sn !== sn) return;
  const body = byId('acq-modal-body');
  // Rows already shown stay, with a message; a dialog that never got any says why in their place.
  const keep = !!body.querySelector('.acq-table');
  if (frameFailed(body, ad, { again: 'loadAcqModal', arg: sn, keep })) return;
  const acqs = ad.acquisitions || [];
  if (!acquisition.members.length) {
    const hm = await api('GET', '/v2/sets/household-members');
    acquisition.members = hm?.members || [];
  }
  acquisition.owner = ad?.owner_user_id ?? loggedInAccount?.id ?? null;
  renderAcqModalBody(sn, acqs, ad?.totals);
}

/**
 * @param {string} sn
 * @param {Acquisition[]} acqs
 * @param {AcquisitionSum | undefined} totals
 */
export function renderAcqModalBody(sn, acqs, totals) {
  acquisition.list = acqs;
  if (!acqs.length) {
    setHtml(byId('acq-modal-body'), html`<div class="text-3-mut pad-y-05">—</div>`);
    return;
  }
  let markup = html`<div class="tw"><table class="dt acq-table" aria-label="${tText('detail.purchase_price')}">
    <thead>
      <tr>
        <th>${tText('detail.qty')}</th>
        <th>${tText('detail.added')}</th>
        <th>${tText('common.condition')}</th>
        <th class="number">${tText('detail.purchase_price')}</th>
        ${acquisition.members.length > 1 ? html`<th>${tText('household.owner')}</th>` : ''}
        <th><span class="vh">${tText('common.actions')}</span></th>
      </tr>
    </thead>
    <tbody>`;

  acqs.forEach(a => {
    const dateIso = isoTag(a.created_at);
    markup = html`${markup}${html`<tr id="acq-row-${a.id}">
      <td>
        <input class="acq-field acq-quantity" id="acq-quantity-${a.id}" inputmode="numeric" type="number" min="1" value="${a.quantity}" aria-label="${tText('detail.qty')}"
          data-blur="acqSave" data-arg="${sn}" data-arg2="${a.id}" data-arg3="qty" data-val="1"
          data-keydown="blurOnEnter" />
      </td>
      <td>${dateField(html`id="acq-date-field-${a.id}" data-change="acqSave" data-arg="${sn}" data-arg2="${a.id}" data-arg3="date" data-val="1"`, dateIso, `acq-date-${a.id}`)}</td>
      <td>
        <select class="acq-field" aria-label="${tText('common.condition')}" data-change="acqSave" data-arg="${sn}" data-arg2="${a.id}" data-arg3="cond" data-val="1">
          <option value="N" ${a.condition !== 'U' ? 'selected' : ''}>${tText('common.condition_new')}</option>
          <option value="U" ${a.condition === 'U' ? 'selected' : ''}>${tText('common.condition_used')}</option>
        </select>
      </td>
      <td class="number">
        <span class="acq-price-field"><input class="acq-field acq-price" id="acq-price-${a.id}" type="text" inputmode="decimal" autocomplete="off" value="${amountForField(a.purchase_price)}" aria-label="${tText('detail.purchase_price')} (${a.currency || totals?.currency || accountCurrency})"
          data-blur="acqSave" data-arg="${sn}" data-arg2="${a.id}" data-arg3="price" data-val="1"
          data-keydown="blurOnEnter" /><span class="acq-currency" aria-hidden="true">${a.currency || totals?.currency || accountCurrency}</span></span>
        <span class="acq-converted" id="acq-um-${a.id}">${convertedText(a, totals)}</span>
      </td>
      ${
        acquisition.members.length > 1
          ? html`<td>
        <select class="acq-field" aria-label="${tText('household.owner')}" data-change="acqSave" data-arg="${sn}" data-arg2="${a.id}" data-arg3="owner" data-val="1">
          ${acquisition.members.map(m => html`<option value="${m.id}"${m.id === (a.owner_user_id ?? acquisition.owner) ? ' selected' : ''}>${m.username}</option>`)}
        </select>
      </td>`
          : ''
      }
      <td class="acq-action">
        ${savedBrand(a.id)}
        <button class="acq-delete" data-click="acqDelete"${genuine()} data-arg="${sn}" data-arg2="${a.id}"
          title="${tText('gallery.delete.title')}" aria-label="${tText('gallery.delete.title')}">${ico('delete')}</button>
      </td>
    </tr>`}`;
  });

  markup = html`${markup}${html`</tbody></table></div>`}`;

  // The server computes the sum (acquisitionTotals); four copies of it here and in the app had drifted.
  markup = html`${markup}${acqSummary(totals)}`;

  setWithFocus(byId('acq-modal-body'), markup);
}

/** The request body for one field; null if the field's value is not valid (the field says why).
 * @param {string} id @param {string} field @param {string} value */
function acqBody(id, field, value) {
  /** @type {{ purchase_price?: number | null, quantity?: number, date?: string, condition?: string, owner_user_id?: number }} */
  const body = {};
  if (field === 'price') {
    const price = amountFromField(`acq-price-${id}`);
    if (!price.ok) return null;
    body.purchase_price = price.value;
  } else if (field === 'qty') {
    const quantity = quantityFromField(`acq-quantity-${id}`);
    if (!quantity.ok) return null;
    body.quantity = quantity.value;
  } else if (field === 'date') {
    if (!purchaseDateValid(`acq-date-field-${id}`)) return null;
    body.date = value;
  } else if (field === 'owner') {
    // An owner change moves exactly this purchase price row, without from_user_id: the server knows the
    // sender from the row. With the viewer as sender it did not find rows of sub-accounts (404).
    body.owner_user_id = parseInt(value, 10);
  } else {
    body.condition = value;
  }
  return body;
}

/** After an owner change almost everything shown is wrong: reload, keeping position and depth. @param {string} sn
 * @param {import('../../../frontend-types/api').ApiResponse<'PUT', `/v2/sets/${string}/acquisitions/${string}`>} d */
function afterOwnerChange(sn, d) {
  if (!d.success) {
    showError(d);
    loadAcqModal(sn);
    return;
  }
  toast(
    tText(d.source_emptied ? 'household.move_ok' : 'household.owner_moved', {
      parts: counted('common.n_parts', d.parts ?? 0),
      figs: counted('common.n_minifigs', d.minifigs ?? 0),
    }),
    'success',
  );
  closeAcqModal();
  closeModal();
  emit('collectionLoad', { restore: true });
}

/** The acquisition summary in the set detail, if that set is still open. @param {string} sn @param {boolean} [onlyOpenSet] */
function refreshAcqSummary(sn, onlyOpenSet = true) {
  api('GET', `/v2/sets/${sn}/acquisitions`)
    .then(ad => {
      if (!ad?.success || (onlyOpenSet && openSet?.set_number !== sn)) return;
      const summaryEl = byId('m-acq-summary');
      if (summaryEl) setHtml(summaryEl, summary(ad.acquisitions, sn));
    })
    .catch(reportTo('purchase-dialogs'));
}

/**
 * @param {string} sn
 * @param {string} id
 * @param {string} field
 * @param {string} value
 */
async function acqSave(sn, id, field, value) {
  const body = acqBody(id, field, value);
  if (!body) return;
  const d = await api('PUT', `/v2/sets/${sn}/acquisitions/${id}`, body);
  if (field === 'owner') {
    afterOwnerChange(sn, d);
    return;
  }
  // The server delivers the recomputed condition aggregate along — write it directly into the gallery list,
  // so that the tile is right without reloading.
  emit('setAggregate', d.set);
  if (!d.success) {
    showError(d);
    if (field === 'date') loadAcqModal(sn); // reset rejected input to the stored value
    return;
  }
  showSaved(id);
  if (field === 'price') {
    const f = byId(`acq-price-${id}`);
    if (f && f !== document.activeElement) f.value = amountForField(body.purchase_price);
  }
  refreshSum(sn);
  // A first purchase in a condition adds a by_condition row, which only a reload shows.
  api('GET', `/v2/sets/${sn}/price-history`).then(renderMarketRows).catch(reportTo('purchase-dialogs'));
  // Pull gallery and finances along: purchase price and quantity affect the tile and the evaluation, which
  // would otherwise stay old until reloading. restore, so that the change does not cost the scrolled depth.
  emit('collectionLoad', { restore: true });
  emit('financesLoad');
  reloadAfterSave(sn, field, value);
}

/**
 * Date or quantity changed: reload the dialog (order, summary, quantity in the set detail). If the price
 * was empty, the server fetched the market price; reload to show it.
 * @param {string} sn @param {string} field @param {string | null} value
 */
function reloadAfterSave(sn, field, value) {
  const emptyPrice = field === 'price' && (value === '' || value === null);
  if (field === 'date' || field === 'qty' || emptyPrice) loadAcqModal(sn);
  if (field === 'date' || field === 'qty') refreshAcqSummary(sn);
  // The condition aggregate comes from the PUT response (above) — here only the acquisition list is re-rendered.
  else if (field === 'cond') refreshAcqSummary(sn, false);
}

/** Nothing of the set is left: its dialogs close instead of leading back to it. */
function closeWithSet() {
  acquisition.sn = null;
  acquisition.back = null;
  closeAcqModal();
  closeModal();
}

/**
 * @param {string} sn
 * @param {string} id
 */
async function acqDelete(sn, id) {
  const name = (openSet?.set_number === sn && openSet.name) || sn;
  const d = await deleteFinal({
    title: tText('acq.delete_title'),
    text: purchaseDeleteText(id, name),
    icon: 'delete',
    request: () => api('DELETE', `/v2/sets/${sn}/acquisitions/${id}`),
  });
  if (!d) return;
  if (d.trash?.length) deletedWithUndo(tText('users.deleted', { name }), d);
  // A deleted acquisition changes inventory and value, and the last one takes the tile along.
  emit('collectionLoad', { restore: true });
  emit('financesLoad');
  // update openSet and the quantity field in the set detail
  if (openSet?.set_number === sn) {
    openSet.quantity = /** @type {number} */ (d.new_quantity);
    setQuantitiesField(openSet.quantity);
  }
  // reload the acquisition dialog
  const ad = await api('GET', `/v2/sets/${sn}/acquisitions`);
  // Only an empty list closes the dialog, not an error while reloading.
  if (!ad.success) {
    showError(ad);
    return;
  }
  if (!ad.acquisitions?.length) {
    closeWithSet();
    return;
  }
  renderAcqModalBody(sn, ad.acquisitions, ad.totals);
  // refresh the short overview in the set detail
  const dvEl = byId('m-acq-summary');
  if (dvEl) setHtml(dvEl, summary(ad.acquisitions, sn));
  // The last acquisition of a condition takes its market row along.
  api('GET', `/v2/sets/${sn}/price-history`).then(renderMarketRows).catch(reportTo('purchase-dialogs'));
}

export function closeAcqModal() {
  byId('acq-modal').classList.remove('open');
  if (acquisition.back) {
    const back = acquisition.back;
    acquisition.back = null;
    back();
  } else if (acquisition.sn) {
    const sn = acquisition.sn;
    byId('set-modal').classList.add('open');
    api('GET', `/v2/sets/${sn}/acquisitions`)
      .then(ad => {
        if (ad?.success) showAcquisitions(sn, ad);
      })
      .catch(reportTo('purchase-dialogs'));
  }
}

/** @param {string} sn @param {import('../../../frontend-types/api').ApiSuccess<'GET', '/v2/sets/{set_number}/acquisitions'>} ad */
function showAcquisitions(sn, ad) {
  const sumEl = byId('m-acq-summary');
  // The rebuild replaces the button the dialog management returned the focus to; without this it would
  // afterwards be on the dialog surface.
  const active = document.activeElement;
  const hadFocus =
    !active || active === document.body || !!sumEl?.contains(active) || active.matches('#set-modal > .modal');
  if (sumEl) setHtml(sumEl, summary(ad.acquisitions, sn));
  const button = hadFocus ? sumEl?.querySelector('[data-click="openAcqModal"]') : null;
  if (button instanceof HTMLElement) button.focus({ preventScroll: true });
  const total = ad.totals?.quantity ?? 0;
  if (total <= 0) return;
  setQuantitiesField(total);
  if (openSet) openSet.quantity = total;
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ─────────────
registerActions({
  acqDelete,
  acqSave,
  closeAcqModal,
  loadAcqModal,
  openAcqModal,
});
