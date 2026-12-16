import { genuine, registerActions } from '../../core/registry.js';
import { tRaw } from '../../../i18n.js';
import { api, apiRaw } from '../../generic/api.js';
import { ico, G, setHtml, emptyState } from '../../generic/dom.js';
import { fmtDate, fmtMoney, amountForField, counted } from '../../generic/format.js';
import { responseError, amountFromField, fieldError, toggleSecret } from '../../generic/form.js';
import { toast } from '../../generic/messages.js';
import { accountCurrency, settingsSnapshot } from '../../core/state.js';
import { COUNTRY_TO_CURRENCY } from '../../generic/currencies.js';
import { html, joinHtml } from '../../core/escaping.js';
import { confirmDelete } from '../../generic/confirm-prompt.js';
import { deleteRestorable } from '../../components/deletion.js';
import { registerView } from '../../core/view-hooks.js';
import {
  setVouchers,
  vouchers,
  COPY_ICON_SVG,
  _plaintext,
  countryCurrency,
  fetchPlaintext,
  groupNumber,
} from '../../components/voucher-list.js';
import { subscribe } from '../../core/events.js';
import { viewState } from '../../core/view-state.js';

const vouchersState = viewState(() => ({
  // Vouchers (LEGO gift cards) sit in the profile instead of a tab of their own, to be quickly reachable.
  /** The id of the voucher currently being edited; null = new entry. */
  /** @type {number | string | null} */
  edited: null,
}));

/** @param {string} id */
const el = (/** @type {string} */ id) => /** @type {Field} */ (document.getElementById(id));

// The handlers take the id FIRST: the dispatcher in actions.js passes `data-arg`, `data-arg2` …
// in order and appends the event LAST, so an `(ev, id)` would silently get the id in `ev`.

/** Revealed PINs: even after fetching only on request, against the shoulder next to you. */
const _visible = new Set();

/** Suggestion in the form and the sentence below it if the chosen currency differs. */
function checkCurrency() {
  const field = G('v-currency'),
    hint = el('v-currency-hint');
  if (!field || !hint) return;
  const should = countryCurrency();
  hint.hidden = field.value === should;
  hint.textContent = tRaw('vouchers.currency_hint', { w: should });
}

/** @param {import('../../../../frontend-types/contract').Voucher} g */
function row(g) {
  const k = _plaintext.get(g.id);
  const openPin = _visible.has(g.id) && !!k;
  // The number in groups of four: 19 digits in one go cannot be read when typing them at the checkout, and
  // that is exactly what it is for. First remove the own separators, otherwise they count ("6123 -456 7-89"). Still the
  // RAW number is copied — with spaces no payment field accepts it.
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
          <span class="voucher-status">${g.balance_checked_at ? tRaw('vouchers.balance_as_of', { date: fmtDate(g.balance_checked_at) }) : tRaw('vouchers.balance_never')}${g.has_pdf ? '' : html` · <span class="voucher-nopdf">${tRaw('vouchers.no_pdf_short')}</span>`}</span>
        </div>
      </div>
      <div class="voucher-pin">
        <span class="voucher-pin-label">${tRaw('vouchers.pin')}</span>
        <code>${g.pin ? (openPin ? k.pin : '••••') : '–'}</code>
        ${
          g.pin
            ? html`<button class="v-btn" data-click="toggleVoucherPin" data-arg="${g.id}"
                     title="${tRaw(openPin ? 'vouchers.pin_hide' : 'vouchers.pin_show')}"
                     aria-label="${tRaw(openPin ? 'vouchers.pin_hide' : 'vouchers.pin_show')}">
                     ${ico(openPin ? 'eye-close' : 'eye')}<span class="v-btn-text">${tRaw(openPin ? 'vouchers.short_hide' : 'vouchers.short_show')}</span></button>
                   <button class="v-btn" data-click="copyVoucher" data-arg="${g.id}" data-arg2="pin"
                     title="${tRaw('vouchers.copy_pin')}"
                     aria-label="${tRaw('vouchers.copy_pin')}">${COPY_ICON_SVG}<span class="v-btn-text">${tRaw('vouchers.short_copy')}</span></button>`
            : ''
        }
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

/** Load and draw the list. */
async function loadVouchers() {
  const list = el('vouchers-list');
  if (!list) return;
  const d = await api('GET', '/v2/vouchers');
  if (!d?.success) {
    setHtml(list, html`<div class="voucher-empty">${tRaw('vouchers.load_error')}</div>`);
    return;
  }
  setVouchers(d.vouchers || []);
  showIssuingCountry(settingsSnapshot);
  const removeEmpty = /** @type {HTMLInputElement | null} */ (G('vouchers-remove-empty'));
  if (removeEmpty) removeEmpty.checked = settingsSnapshot?.remove_empty_vouchers === '1';
  const cur = G('v-currency');
  if (cur && !vouchersState.edited && !G('v-amount')?.value) cur.value = countryCurrency();
  checkCurrency();
  setHtml(
    list,
    vouchers().length
      ? joinHtml(vouchers().map(row))
      : emptyState({
          ico: 'voucher',
          title: tRaw('vouchers.empty'),
          text: tRaw('vouchers.empty_hint'),
          button: { text: tRaw('vouchers.first'), click: 'focusField', arg: 'v-number', kind: 'bs voucher-first' },
        }),
  );
  // Sum, "query all" and export have nothing to do without vouchers.
  document.querySelectorAll('[data-only-with-vouchers]').forEach(e => {
    /** @type {HTMLElement} */ (e).hidden = !vouchers().length;
  });

  // The sum per currency: adding up mixed ones would look right and be wrong; with no value at all only
  // the label "sum" stood there.
  const sumEl = el('vouchers-total');
  if (sumEl) {
    /** @type {Map<string, number>} */
    const per = new Map();
    for (const g of vouchers()) per.set(g.currency, (per.get(g.currency) || 0) + g.amount);
    sumEl.textContent = [...per].map(([w, voucherAmount]) => fmtMoney(voucherAmount, w)).join(' · ');
  }
}

function clearForm() {
  vouchersState.edited = null;
  const cur = G('v-currency');
  if (cur) cur.value = countryCurrency();
  checkCurrency();
  for (const id of ['v-number', 'v-pin', 'v-amount']) {
    const e = el(id);
    if (e) e.value = '';
  }
  // A revealed PIN field would show the next voucher's PIN in plain text.
  if (el('v-pin')?.type === 'text') toggleSecret('v-pin');
  const file = el('v-pdf');
  if (file) {
    file.value = '';
    voucherFileSelected.call(file);
  }
  setFormTitle('vouchers.add', 'plus');
  const cancel = el('v-cancel');
  if (cancel) cancel.hidden = true;
}

/** Title and its icon together: textContent alone dropped the icon i18n.js put in front.
 * @param {string} key @param {string} icon */
function setFormTitle(key, icon) {
  const title = el('vouchers-form-title');
  if (!title) return;
  title.dataset.i18n = key;
  title.dataset.ico = icon;
  setHtml(title, html`${ico(icon)}<span class="ico-text">${tRaw(key)}</span>`);
}

/** @param {string} id */
function editVoucher(id) {
  const g = vouchers().find(x => String(x.id) === String(id));
  if (!g) return;
  vouchersState.edited = g.id;
  // Without a fetch the form carries the mask; the server leaves it standing as "unchanged".
  const k = _plaintext.get(g.id);
  el('v-number').value = k ? k.number : g.number;
  el('v-pin').value = (k ? k.pin : g.pin) || '';
  el('v-amount').value = amountForField(g.amount);
  const cur = el('v-currency');
  if (cur) cur.value = g.currency;
  setFormTitle('vouchers.edit', 'edit');
  el('v-cancel').hidden = false;
  // The file stays as it is: a voucher gets its PDF when created. Replacing it afterwards
  // would be a process of its own and answers no question anyone has.
  const pdfRow = el('v-pdf').parentElement;
  if (pdfRow) pdfRow.hidden = true;
  el('v-number').focus();
}

function cancelVoucher() {
  clearForm();
  const pdfRow = el('v-pdf').parentElement;
  if (pdfRow) pdfRow.hidden = false;
}

/** Server error codes → field in the form (message at the field instead of a toast). */
const VOUCHER_FIELDS = {
  number_invalid: 'v-number',
  voucher_exists: 'v-number',
  pin_invalid: 'v-pin',
  amount_invalid: 'v-amount',
  currency_invalid: 'v-currency',
};

/** @typedef {{ number: string, pin: string, amount: number | string, currency: string }} VoucherInput */

/** @param {VoucherInput} v */
async function updateVoucher(v) {
  const d = await api('PUT', `/v2/vouchers/${vouchersState.edited}`, v);
  if (!d?.success) {
    responseError(d, VOUCHER_FIELDS, tRaw('vouchers.save_error'));
    return;
  }
  _plaintext.delete(vouchersState.edited);
  toast(tRaw('vouchers.saved'), 'success');
  clearForm();
  const pdfRow = el('v-pdf').parentElement;
  if (pdfRow) pdfRow.hidden = false;
  await loadVouchers();
}

/** The PDF did not yield enough. What WAS read is filled in — the user adds the rest and presses once
 * more, with the same file. That is the difference between "did not work" and "the amount is still
 * missing here". @param {{ number?: string, pin?: string, amount?: number | string | null, currency?: string }} g what the server read @param {VoucherInput} v */
function fillFromPdf(g, v) {
  if (g.number && !v.number) el('v-number').value = g.number;
  if (g.pin && !v.pin) el('v-pin').value = g.pin;
  if (g.amount != null && v.amount === '') el('v-amount').value = amountForField(g.amount);
  if (g.currency && el('v-currency')) el('v-currency').value = g.currency;
}

/** FormData instead of api(): the helper sends JSON. A file only goes as multipart, and the browser sets
 * `Content-Type` itself in the process (including boundary) — setting it here breaks the request. Only
 * filled-in fields are sent: an empty field would overwrite what was read from the PDF with nothing.
 * @param {File} file @param {VoucherInput} v */
async function uploadVoucherPdf(file, v) {
  const form = new FormData();
  form.append('file', file);
  if (v.number) form.append('number', v.number);
  if (v.pin) form.append('pin', v.pin);
  if (v.amount !== '') form.append('amount', String(v.amount));
  if (v.currency) form.append('currency', v.currency);
  let r, d;
  try {
    r = await apiRaw('POST', '/v2/vouchers/pdf', { body: form });
    d = await r.json();
  } catch {
    toast(tRaw('vouchers.save_error'), 'error');
    return;
  }
  if (r.status === 422) {
    fillFromPdf(d?.parsed || {}, v);
    toast(tRaw('vouchers.pdf_incomplete'), 'error');
    return;
  }
  if (!d?.success) {
    responseError(d, VOUCHER_FIELDS, tRaw('vouchers.save_error'));
    return;
  }
  // Whether a PDF yielded one or several vouchers is decided by the server; `multiple` says so. Then
  // the same message as for CSV imports, so that nobody reads "saved" for three vouchers and guesses.
  if (d.multiple) {
    toast(
      tRaw('import.summary', {
        added: d.multiple.added,
        updated: d.multiple.updated,
        errors: counted('common.n_errors', Number(d.multiple.errors) || 0),
      }),
      d.multiple.errors ? 'info' : 'success',
    );
  } else {
    toast(tRaw('vouchers.saved'), 'success');
  }
  clearForm();
  await loadVouchers();
}

/** @param {VoucherInput} v */
async function createVoucher(v) {
  const d = await api('POST', '/v2/vouchers', v);
  if (!d?.success) {
    responseError(d, VOUCHER_FIELDS, tRaw('vouchers.save_error'));
    return;
  }
  toast(tRaw('vouchers.saved'), 'success');
  clearForm();
  await loadVouchers();
}

/**
 * Save, one button for both paths: if a file is in the field, the server reads it, and filled-in fields
 * win. That way one can upload a PDF and add the amount oneself if it does not yield it.
 */
async function saveVoucher() {
  const number = el('v-number').value.trim();
  const pin = el('v-pin').value.trim();
  const voucherAmount = amountFromField('v-amount', 'common.value_negative');
  const file = el('v-pdf')?.files?.[0] || null;
  // All gaps at once: the server reported them one after the other. A PDF can deliver number and amount.
  const empty = file ? [] : [!number && 'v-number', voucherAmount.ok && voucherAmount.value === null && 'v-amount'];
  const missing = /** @type {string[]} */ (empty.filter(Boolean));
  for (const id of missing) fieldError(id, tRaw('vouchers.required_missing'));
  if (!voucherAmount.ok || missing.length) {
    el(missing[0] ?? 'v-amount')?.focus();
    return;
  }
  const v = { number, pin, amount: voucherAmount.value ?? '', currency: el('v-currency')?.value || 'CHF' };
  if (vouchersState.edited) await updateVoucher(v);
  else if (file) await uploadVoucherPdf(file, v);
  else await createVoucher(v);
}

/** @param {string} id */
async function deleteVoucher(id) {
  const g = vouchers().find(x => String(x.id) === String(id));
  if (!g) return;
  // A voucher is cash, hence the question; the server keeps the card for the undo: the toast
  // restores it with PIN and PDF, as with the wanted list (js/components/deletion.js).
  const yes = await confirmDelete(
    tRaw('vouchers.delete_title'),
    tRaw('vouchers.delete_confirm', { number: groupNumber(g.number) }),
    'delete',
    { button: 'common.delete', kind: 'bd' },
  );
  if (!yes) return;
  _plaintext.delete(g.id);
  await deleteRestorable({
    request: () => api('DELETE', `/v2/vouchers/${id}`),
    message: tRaw('vouchers.deleted'),
    undo: async () => {
      const r = await api('POST', `/v2/vouchers/${id}/restore`);
      if (!r?.success) toast(r?.error || tRaw('vouchers.save_error'), 'error');
      return !!r?.success;
    },
    after: loadVouchers,
  });
  await loadVouchers();
}

/** @param {string} id */
async function toggleVoucherPin(id) {
  const n = Number(id);
  if (_visible.has(n)) _visible.delete(n);
  else if (await fetchPlaintext(n)) _visible.add(n);
  else return;
  loadVouchers();
}

/**
 * Save the issuing country — a global setting.
 *
 * A path of its own and not the big save button of the settings page: the field stands in the
 * voucher section, and whoever chooses something there expects it to apply. The server only accepts the value from an
 * admin — that is why the field is not even visible for everyone else (`admin-only` in its template).
 */
async function saveVoucherCountry() {
  const field = el('voucher-country');
  if (!field) return;
  const d = await api('POST', '/v2/settings', { voucher_country: field.value });
  if (d?.success && settingsSnapshot) settingsSnapshot.voucher_country = G('voucher-country')?.value;
  if (!vouchersState.edited) {
    const cur = G('v-currency');
    if (cur) cur.value = countryCurrency();
  }
  checkCurrency();
  showCountryCurrency();
  await loadVouchers();
  toast(d?.success ? tRaw('settings.saved') : d?.error || tRaw('settings.error'), d?.success ? 'success' : 'error');
}

/** The name of the chosen file next to the button — the native field showed it itself. @this {HTMLInputElement | undefined} */
function voucherFileSelected() {
  const name = el('v-pdf-name');
  if (!name) return;
  const file = this?.files?.[0];
  name.textContent = file ? file.name : tRaw('vouchers.pdf_none');
}

/** The saved issuing country, else the one of the account's currency. The value is not secret and
 * reaches every account; only an administrator sees and sets the field.
 * @param {Record<string, string> | null} s */
function showIssuingCountry(s) {
  const field = G('voucher-country');
  if (field) field.value = s?.voucher_country || COUNTRY_TO_CURRENCY[accountCurrency] || 'de-CH';
  showCountryCurrency();
}

/** Below the issuing country: in which currency its cards are denominated. */
function showCountryCurrency() {
  const row = el('voucher-country-currency');
  if (row) row.textContent = tRaw('vouchers.country_currency', { w: countryCurrency() });
}

registerActions({
  checkCurrency,
  voucherFileSelected,
  loadVouchers,
  saveVoucher,
  editVoucher,
  cancelVoucher,
  deleteVoucher,
  toggleVoucherPin,
  saveVoucherCountry,
});

// "More" collapses as soon as someone taps next to it, chooses inside it or presses Escape.
if (typeof document !== 'undefined') {
  document.addEventListener('click', ev => {
    const target = ev.target instanceof Element ? ev.target : null;
    for (const d of document.querySelectorAll('details.v-more[open]'))
      if (!d.contains(target) || target?.closest('.more-list button'))
        /** @type {HTMLDetailsElement} */ (d).open = false;
  });
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    for (const d of document.querySelectorAll('details.v-more[open]')) {
      /** @type {HTMLDetailsElement} */ (d).open = false;
      if (d.contains(document.activeElement)) /** @type {HTMLElement|null} */ (d.querySelector('summary'))?.focus();
    }
  });
}

registerView('vouchers', { open: loadVouchers });

subscribe('settingsApplied', showIssuingCountry);
// A balance lookup or a restore elsewhere changed the list.
subscribe('vouchersChanged', () => loadVouchers());
