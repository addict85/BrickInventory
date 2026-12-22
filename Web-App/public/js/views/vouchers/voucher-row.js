// One voucher in the list: number, amount, balance state, the PIN behind a button, and its actions.
import { genuine } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { ico } from '../../generic/dom.js';
import { fmtDate, fmtMoney } from '../../generic/format.js';
import { html } from '../../core/escaping.js';
import { COPY_ICON_SVG, _plaintext, countryCurrency, groupNumber } from '../../components/voucher-list.js';

/** Revealed PINs: even after fetching only on request, against the shoulder next to you. */
export const visiblePins = new Set();

/** @param {number} id @param {boolean} openPin */
function pinButtons(id, openPin) {
  return html`<button class="v-btn" data-click="toggleVoucherPin" data-arg="${id}"
                     title="${tRaw(openPin ? 'vouchers.pin_hide' : 'vouchers.pin_show')}"
                     aria-label="${tRaw(openPin ? 'vouchers.pin_hide' : 'vouchers.pin_show')}">
                     ${ico(openPin ? 'eye-close' : 'eye')}<span class="v-btn-text">${tRaw(openPin ? 'vouchers.short_hide' : 'vouchers.short_show')}</span></button>
                   <button class="v-btn" data-click="copyVoucher" data-arg="${id}" data-arg2="pin"
                     title="${tRaw('vouchers.copy_pin')}"
                     aria-label="${tRaw('vouchers.copy_pin')}">${COPY_ICON_SVG}<span class="v-btn-text">${tRaw('vouchers.short_copy')}</span></button>`;
}

/** @param {{ balance_checked_at?: string | null, has_pdf?: boolean }} g */
function balanceState(g) {
  const checked = g.balance_checked_at
    ? tRaw('vouchers.balance_as_of', { date: fmtDate(g.balance_checked_at) })
    : tRaw('vouchers.balance_never');
  return html`${checked}${g.has_pdf ? '' : html` · <span class="voucher-nopdf">${tRaw('vouchers.no_pdf_short')}</span>`}`;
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
                  title="${tRaw('vouchers.copy_number')}"
                  aria-label="${tRaw('vouchers.copy_number')}">${COPY_ICON_SVG}<span class="v-btn-text">${tRaw('vouchers.short_copy')}</span></button>
        </div>
        <div class="voucher-meta">
          <span class="voucher-amount">${fmtMoney(g.amount, g.currency)}</span>
          ${countryCurrency() && g.currency !== countryCurrency() ? html`<span class="voucher-deviation">${tRaw('vouchers.currency_different', { w: countryCurrency() })}</span>` : ''}
          <!-- The status NEXT TO the amount, not instead of it: an amount alone says nothing
               without the date it was queried; a never queried card says so in WORDS, not by colour. -->
          <span class="voucher-status">${balanceState(g)}</span>
        </div>
      </div>
      <div class="voucher-pin">
        <span class="voucher-pin-label">${tRaw('vouchers.pin')}</span>
        <code>${g.pin ? (openPin ? k.pin : '••••') : '–'}</code>
        ${g.pin ? pinButtons(g.id, openPin) : ''}
      </div>
      <div class="voucher-actions">
        <button class="btn bs btn-sm v-text" type="button" data-click="editVoucher" data-arg="${g.id}"
                aria-label="${tRaw('common.edit')}: ${number}">${ico('edit')}<span>${tRaw('common.edit')}</span></button>
        <details class="more-menu v-more">
          <summary class="btn bs btn-sm v-text" aria-label="${tRaw('vouchers.more')}: ${number}">${ico('menu')}<span>${tRaw('vouchers.more')}</span></summary>
          <div class="more-list">
            ${g.pin ? html`<button class="btn bs btn-sm v-text" type="button" data-click="queryBalance" data-arg="${g.id}">${ico('refresh')}<span>${tRaw('vouchers.balance_one')}</span></button>` : ''}
            <button class="btn bs btn-sm v-text" type="button" data-click="openVoucherPdf" data-arg="${g.id}">${ico('file')}<span>${tRaw('vouchers.pdf_open')}</span></button>
            <button class="btn bs btn-sm v-text v-btn-danger" type="button" data-click="deleteVoucher"${genuine()} data-arg="${g.id}"
                    aria-label="${tRaw('common.delete')}: ${number}">${ico('delete')}<span>${tRaw('common.delete')}</span></button>
          </div>
        </details>
      </div>
    </div>`;
}
