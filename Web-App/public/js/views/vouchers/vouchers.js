import { registerActions } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { api, apiRaw } from '../../generic/api.js';
import { ico, byId, setHtml, elementById, queryAll, queryOne } from '../../generic/dom.js';
import { fmtMoney, amountForField, counted } from '../../generic/format.js';
import { responseError, amountFromField, requiredFilled, toggleSecret } from '../../generic/form.js';
import { toast } from '../../generic/messages.js';
import { accountCurrency, settingsSnapshot } from '../../core/state.js';
import { COUNTRY_TO_CURRENCY } from '../../generic/currencies.js';
import { html, joinHtml } from '../../core/escaping.js';
import { confirmDelete, withAdminStepUp } from '../../generic/confirm-prompt.js';
import { deleteRestorable } from '../../components/deletion.js';
import { registerView } from '../../core/view-hooks.js';
import {
  setVouchers,
  vouchers,
  _plaintext,
  countryCurrency,
  fetchPlaintext,
  groupNumber,
} from '../../components/voucher-list.js';
import { subscribe } from '../../core/events.js';
import { viewState } from '../../core/view-state.js';
import { frameEmpty, frameFailed, frameLoading } from '../../components/view-frame.js';
import { visiblePins, row } from './voucher-row.js';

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

/** Suggestion in the form and the sentence below it if the chosen currency differs. */
function checkCurrency() {
  const field = byId('v-currency'),
    hint = el('v-currency-hint');
  if (!field || !hint) return;
  const should = countryCurrency();
  hint.hidden = field.value === should;
  hint.textContent = tText('vouchers.currency_hint', { w: should });
}

/** What stands below the cards: sum, balance query and export. @param {boolean} asksLego */
function showAroundList(asksLego) {
  // Sum, "query all" and export have nothing to do without vouchers.
  for (const e of queryAll('[data-only-with-vouchers]')) e.hidden = !vouchers().length;
  // The switch below the button goes too: empty cards are only ever removed after a query.
  const query = el('vouchers-balance-query');
  if (query && !asksLego) query.hidden = true;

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

/** Load and draw the list. */
async function loadVouchers() {
  const list = el('vouchers-list');
  if (!list) return;
  if (!list.childElementCount) frameLoading(list, { kind: 'rows', count: 3 });
  const d = await api('GET', '/v2/vouchers');
  if (frameFailed(list, d, { again: 'loadVouchers', title: tText('vouchers.load_error') })) return;
  const asksLego = !d.balance_lookup_off;
  setVouchers(d.vouchers || [], asksLego);
  showIssuingCountry(settingsSnapshot);
  const removeEmpty = elementById('vouchers-remove-empty', HTMLInputElement);
  if (removeEmpty) removeEmpty.checked = settingsSnapshot?.remove_empty_vouchers === '1';
  const cur = byId('v-currency');
  if (cur && !vouchersState.edited && !byId('v-amount')?.value) cur.value = countryCurrency();
  checkCurrency();
  if (vouchers().length) setHtml(list, joinHtml(vouchers().map(row)));
  else
    frameEmpty(list, {
      ico: 'voucher',
      title: tText('vouchers.empty'),
      text: tText(asksLego ? 'vouchers.empty_hint' : 'vouchers.empty_hint_no_query'),
      button: {
        text: tText('vouchers.first'),
        click: 'focusField',
        arg: 'v-number',
        kind: 'btn-secondary voucher-first',
      },
    });
  showAroundList(asksLego);
}

function clearForm() {
  vouchersState.edited = null;
  const cur = byId('v-currency');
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
  setHtml(title, html`${ico(icon)}<span class="ico-text">${tText(key)}</span>`);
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
    responseError(d, VOUCHER_FIELDS, tText('vouchers.save_error'));
    return;
  }
  _plaintext.delete(vouchersState.edited);
  toast(tText('vouchers.saved'), 'success');
  clearForm();
  const pdfRow = el('v-pdf').parentElement;
  if (pdfRow) pdfRow.hidden = false;
  await loadVouchers();
}

/** What was read is filled in; the user adds the rest and sends the same file again.
 * @param {{ number?: string, pin?: string, amount?: number | string | null, currency?: string }} g what the server read @param {VoucherInput} v */
function fillFromPdf(g, v) {
  if (g.number && !v.number) el('v-number').value = g.number;
  if (g.pin && !v.pin) el('v-pin').value = g.pin;
  if (g.amount != null && v.amount === '') el('v-amount').value = amountForField(g.amount);
  if (g.currency && el('v-currency')) el('v-currency').value = g.currency;
}

/** Multipart, with the browser setting Content-Type and boundary; only filled fields go, or empty ones
 * would overwrite what the PDF gave.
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
    toast(tText('vouchers.save_error'), 'error');
    return;
  }
  if (r.status === 422) {
    fillFromPdf(d?.parsed || {}, v);
    toast(tText('vouchers.pdf_incomplete'), 'error');
    return;
  }
  if (!d?.success) {
    responseError(d, VOUCHER_FIELDS, tText('vouchers.save_error'));
    return;
  }
  // Whether a PDF yielded one or several vouchers is decided by the server; `multiple` says so. Then
  // the same message as for CSV imports, so that nobody reads "saved" for three vouchers and guesses.
  if (d.multiple) {
    toast(
      tText('import.summary', {
        added: d.multiple.added,
        updated: d.multiple.updated,
        errors: counted('common.n_errors', Number(d.multiple.errors) || 0),
      }),
      d.multiple.errors ? 'info' : 'success',
    );
  } else {
    toast(tText('vouchers.saved'), 'success');
  }
  clearForm();
  await loadVouchers();
}

/** @param {VoucherInput} v */
async function createVoucher(v) {
  const d = await api('POST', '/v2/vouchers', v);
  if (!d?.success) {
    responseError(d, VOUCHER_FIELDS, tText('vouchers.save_error'));
    return;
  }
  toast(tText('vouchers.saved'), 'success');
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
  // All gaps at once (the server reported them one after the other); a chosen PDF waives both in the markup.
  if (!requiredFilled(el('voucher-form-card')) || !voucherAmount.ok) return;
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
    tText('vouchers.delete_title'),
    tText('vouchers.delete_confirm', { number: groupNumber(g.number) }),
    'delete',
    { button: 'common.delete', kind: 'btn-danger' },
  );
  if (!yes) return;
  _plaintext.delete(g.id);
  await deleteRestorable({
    request: () => api('DELETE', `/v2/vouchers/${id}`),
    message: tText('vouchers.deleted'),
    undo: async () => {
      const r = await api('POST', `/v2/vouchers/${id}/restore`);
      if (!r?.success) toast(r?.error || tText('vouchers.save_error'), 'error');
      return !!r?.success;
    },
    after: loadVouchers,
  });
  await loadVouchers();
}

/** @param {string} id */
async function toggleVoucherPin(id) {
  const n = Number(id);
  if (visiblePins.has(n)) visiblePins.delete(n);
  else if (await fetchPlaintext(n)) visiblePins.add(n);
  else return;
  loadVouchers();
}

/** Its own save path: whoever chooses in the voucher section expects it to apply. Admins only. */
async function saveVoucherCountry() {
  const field = el('voucher-country');
  if (!field) return;
  const d = await withAdminStepUp(proof => api('POST', '/v2/settings', { voucher_country: field.value, ...proof }));
  if (d?.success && settingsSnapshot) settingsSnapshot.voucher_country = byId('voucher-country')?.value;
  if (!vouchersState.edited) {
    const cur = byId('v-currency');
    if (cur) cur.value = countryCurrency();
  }
  checkCurrency();
  showCountryCurrency();
  await loadVouchers();
  toast(d?.success ? tText('settings.saved') : d?.error || tText('settings.error'), d?.success ? 'success' : 'error');
}

/** The name of the chosen file next to the button — the native field showed it itself. @this {HTMLInputElement | undefined} */
function voucherFileSelected() {
  const name = el('v-pdf-name');
  if (!name) return;
  const file = this?.files?.[0];
  name.textContent = file ? file.name : tText('vouchers.pdf_none');
}

/** The saved issuing country, else the one of the account's currency. The value is not secret and
 * reaches every account; only an administrator sees and sets the field.
 * @param {Record<string, string> | null} s */
function showIssuingCountry(s) {
  const field = byId('voucher-country');
  if (field) field.value = s?.voucher_country || COUNTRY_TO_CURRENCY[accountCurrency] || 'de-CH';
  showCountryCurrency();
}

/** Below the issuing country: in which currency its cards are denominated. */
function showCountryCurrency() {
  const row = el('voucher-country-currency');
  if (row) row.textContent = tText('vouchers.country_currency', { w: countryCurrency() });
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
      if (d instanceof HTMLDetailsElement && (!d.contains(target) || target?.closest('.more-list button')))
        d.open = false;
  });
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    for (const d of document.querySelectorAll('details.v-more[open]')) {
      if (d instanceof HTMLDetailsElement) d.open = false;
      if (d.contains(document.activeElement)) queryOne('summary', d)?.focus();
    }
  });
}

registerView('vouchers', { open: loadVouchers });

subscribe('settingsApplied', showIssuingCountry);
// A balance lookup or a restore elsewhere changed the list.
subscribe('vouchersChanged', () => loadVouchers());
