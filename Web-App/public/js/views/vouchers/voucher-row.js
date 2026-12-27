// One voucher in the list: number, amount, balance state, the PIN behind a button, and its actions.
import { genuine } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { ico } from '../../generic/dom.js';
import { fmtDate, fmtMoney } from '../../generic/format.js';
import { html } from '../../core/escaping.js';
import {
  COPY_ICON_SVG,
  _plaintext,
  balanceLookup,
  countryCurrency,
  groupNumber,
} from '../../components/voucher-list.js';

/** Revealed PINs: even after fetching only on request, against the shoulder next to you. */
export const visiblePins = new Set();

/** @param {number} id @param {boolean} openPin */
function pinButtons(id, openPin) {
  return html`<button class="v-btn" data-click="toggleVoucherPin" data-arg="${id}"
                     title="${tText(openPin ? 'vouchers.pin_hide' : 'vouchers.pin_show')}"
                     aria-label="${tText(openPin ? 'vouchers.pin_hide' : 'vouchers.pin_show')}">
                     ${ico(openPin ? 'eye-close' : 'eye')}<span class="v-btn-text">${tText(openPin ? 'vouchers.short_hide' : 'vouchers.short_show')}</span></button>
                   <button class="v-btn" data-click="copyVoucher" data-arg="${id}" data-arg2="pin"
                     title="${tText('vouchers.copy_pin')}"
                     aria-label="${tText('vouchers.copy_pin')}">${COPY_ICON_SVG}<span class="v-btn-text">${tText('vouchers.short_copy')}</span></button>`;
}

/** @param {{ balance_checked_at?: string | null, has_pdf?: boolean }} g */
function balanceState(g) {
  const checked = g.balance_checked_at
    ? tText('vouchers.balance_as_of', { date: fmtDate(g.balance_checked_at) })
    : balanceLookup()
      ? tText('vouchers.balance_never')
      : ''; // without a query „never queried“ would ask for something nobody can do
  return html`${checked}${checked && !g.has_pdf ? ' · ' : ''}${g.has_pdf ? '' : html`<span class="voucher-nopdf">${tText('vouchers.no_pdf_short')}</span>`}`;
}

/** @param {import('../../../../frontend-types/contract').Voucher} g */
export function row(g) {
  const k = _plaintext.get(g.id);
  const openPin = visiblePins.has(g.id) && !!k;
  // Groups of four for reading at the checkout; the raw number is copied, since no payment field takes spaces.
  const number = groupNumber(k ? k.number : g.number);
  return html`
    <div class="voucher-row" data-id="${g.id}">
      <div class="voucher-main">
        <div class="voucher-num-row">
          <span class="voucher-num">${number}</span>
          <button class="v-btn" data-click="copyVoucher" data-arg="${g.id}" data-arg2="number"
                  title="${tText('vouchers.copy_number')}"
                  aria-label="${tText('vouchers.copy_number')}">${COPY_ICON_SVG}<span class="v-btn-text">${tText('vouchers.short_copy')}</span></button>
        </div>
        <div class="voucher-meta">
          <span class="voucher-amount">${fmtMoney(g.amount, g.currency)}</span>
          ${countryCurrency() && g.currency !== countryCurrency() ? html`<span class="voucher-deviation">${tText('vouchers.currency_different', { w: countryCurrency() })}</span>` : ''}
          <!-- The status NEXT TO the amount, not instead of it: an amount alone says nothing
               without the date it was queried; a never queried card says so in WORDS, not by colour. -->
          <span class="voucher-status">${balanceState(g)}</span>
        </div>
      </div>
      <div class="voucher-pin">
        <span class="voucher-pin-label">${tText('vouchers.pin')}</span>
        <code>${g.pin ? (openPin ? k.pin : '••••') : '–'}</code>
        ${g.pin ? pinButtons(g.id, openPin) : ''}
      </div>
      <div class="voucher-actions">
        <button class="btn btn-secondary btn-sm v-text" type="button" data-click="editVoucher" data-arg="${g.id}"
                aria-label="${tText('common.edit')}: ${number}">${ico('edit')}<span>${tText('common.edit')}</span></button>
        <details class="more-menu v-more">
          <summary class="btn btn-secondary btn-sm v-text" aria-label="${tText('vouchers.more')}: ${number}">${ico('menu')}<span>${tText('vouchers.more')}</span></summary>
          <div class="more-list">
            ${g.pin && balanceLookup() ? html`<button class="btn btn-secondary btn-sm v-text" type="button" data-click="queryBalance" data-arg="${g.id}">${ico('refresh')}<span>${tText('vouchers.balance_one')}</span></button>` : ''}
            <button class="btn btn-secondary btn-sm v-text" type="button" data-click="openVoucherPdf" data-arg="${g.id}">${ico('file')}<span>${tText('vouchers.pdf_open')}</span></button>
            <button class="btn btn-secondary btn-sm v-text v-btn-danger" type="button" data-click="deleteVoucher"${genuine()} data-arg="${g.id}"
                    aria-label="${tText('common.delete')}: ${number}">${ico('delete')}<span>${tText('common.delete')}</span></button>
          </div>
        </details>
      </div>
    </div>`;
}
