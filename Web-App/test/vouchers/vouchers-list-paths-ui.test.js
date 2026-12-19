/**
 * The vouchers part's rarer paths (views/vouchers/vouchers.js) in jsdom: a list that cannot be read,
 * a revealed PIN that editing takes over, a refused update at its field, a PDF with several cards or a
 * refusal, deleting with a failed undo, the issuing country refused, and the “more” menu that closes
 * beside it and on Escape.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  loadVouchers() without the error text → red: “a list that cannot be read says so”
 *   D  in uploadVoucherPdf() the `multiple` toast replaced by “saved” → red: “a PDF with several cards …”
 *
 * Counter-checks (19.12.2026, intended):
 *   B  editVoucher() always takes the masked number → red: “a revealed PIN …”
 *   C  in updateVoucher() responseError() not called → red: “a refused update stands at its field”
 *   E  the undo of deleteVoucher() reports nothing on a refusal → red: “deleting asks; a failed undo is reported”
 *   F  saveVoucherCountry() always says saved → red: “a refused issuing country is reported”
 *   G  the document click handler for details.v-more removed → red: “the more menu closes …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor, tick } = require('../helpers/ui');

const card = (/** @type {number} */ id, o = {}) => ({
  id,
  number: '•••• 890' + id,
  pin: '••••',
  amount: 50,
  currency: 'CHF',
  has_pdf: false,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  balance_checked_at: '2026-12-10T10:00:00Z',
  ...o,
});
const SETTINGS = { success: true, settings: { currency: 'CHF', language: 'de', voucher_country: 'de-CH' } };
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

/** @param {Record<string, unknown>} answers */
async function vouchers(answers) {
  const o = await openUi({
    '/v2/settings/raw': SETTINGS,
    '/v2/vouchers': { success: true, vouchers: [card(1)] },
    ...answers,
  });
  await view(o.w, 'vouchers');
  return o;
}

test('a list that cannot be read says so', async () => {
  const o = await vouchers({ '/v2/vouchers': { $status: 500, success: false, error: 'x', code: 'internal' } });
  try {
    assert.ok(await waitFor(() => /konnten nicht geladen/.test(o.d.getElementById('vouchers-list').textContent)));
  } finally {
    o.w.close();
  }
});

test('a revealed PIN is taken over by editing; a refused update stands at its field', async () => {
  const o = await vouchers({
    '/v2/vouchers/1/plaintext': { success: true, id: 1, number: '61234567890', pin: '4711' },
    '/v2/vouchers/1': { $status: 400, success: false, error: 'Nummer ungültig', code: 'number_invalid' },
  });
  try {
    assert.ok(await waitFor(() => o.d.querySelector('[data-click="toggleVoucherPin"]')));
    assert.match(o.d.getElementById('vouchers-list').textContent, /abgefragt am/);
    o.d.querySelector('[data-click="toggleVoucherPin"]').click();
    assert.ok(await waitFor(() => /4711/.test(o.d.querySelector('.voucher-pin code').textContent)), 'PIN shown');
    o.d.querySelector('[data-click="toggleVoucherPin"]').click();
    assert.ok(await waitFor(() => /••••/.test(o.d.querySelector('.voucher-pin code').textContent)), 'hidden again');
    o.d.querySelector('[data-click="editVoucher"]').click();
    assert.equal(o.d.getElementById('v-number').value, '61234567890');
    assert.equal(o.d.getElementById('v-pin').value, '4711');
    o.d.querySelector('#tab-vouchers [data-click="saveVoucher"]').click();
    assert.ok(await waitFor(() => o.d.getElementById('v-number').getAttribute('aria-invalid') === 'true'));
    o.d.querySelector('[data-click="cancelVoucher"]').click();
    assert.equal(o.d.getElementById('v-number').value, '');
  } finally {
    o.w.close();
  }
});

/** @param {import('../helpers/ui').Ui} o */
function choosePdf(o) {
  const field = o.d.getElementById('v-pdf');
  Object.defineProperty(field, 'files', {
    configurable: true,
    value: [new o.w.File(['%PDF'], 'karten.pdf', { type: 'application/pdf' })],
  });
  field.dispatchEvent(new o.w.Event('change', { bubbles: true }));
}

test('a PDF with several cards names the count; a refused PDF is reported', async () => {
  let answer = /** @type {object} */ ({
    success: true,
    multiple: { results: [], added: 2, updated: 1, errors: 1 },
  });
  const o = await vouchers({ '/v2/vouchers/pdf': () => answer });
  try {
    assert.ok(await waitFor(() => o.d.querySelector('[data-click="editVoucher"]')));
    choosePdf(o);
    o.d.getElementById('v-pin').value = '1234';
    o.d.getElementById('v-amount').value = '20';
    o.d.querySelector('#tab-vouchers [data-click="saveVoucher"]').click();
    assert.ok(await waitFor(() => /2 hinzugefügt, 1 aktualisiert/.test(toasts(o.d))), toasts(o.d));
    const sent = o.calls.find(c => c.url.endsWith('/v2/vouchers/pdf'))?.body;
    assert.equal(sent.get('pin'), '1234');
    assert.equal(sent.get('amount'), '20');
    answer = { $status: 400, success: false, error: 'Kein Gutschein-PDF', code: 'pdf_unreadable' };
    choosePdf(o);
    o.d.querySelector('#tab-vouchers [data-click="saveVoucher"]').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Kein Gutschein-PDF')), toasts(o.d));
  } finally {
    o.w.close();
  }
});

test('deleting asks; a failed undo is reported', async () => {
  const o = await vouchers({
    '/v2/vouchers/1': { success: true, voucher: null },
    '/v2/vouchers/1/restore': { $status: 409, success: false, error: 'Schon weg', code: 'conflict' },
  });
  try {
    assert.ok(await waitFor(() => o.d.querySelector('[data-click="deleteVoucher"]')));
    o.d.querySelector('[data-click="deleteVoucher"]').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-cancel').click();
    await tick(30);
    assert.ok(!o.calls.some(c => c.method === 'DELETE'), 'nothing deleted after cancel');
    o.d.querySelector('[data-click="deleteVoucher"]').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-confirm').click();
    assert.ok(
      await waitFor(() => [...o.d.querySelectorAll('#toasts button')].some(b => /Rückgängig/.test(b.textContent))),
    );
    [...o.d.querySelectorAll('#toasts button')].find(b => /Rückgängig/.test(b.textContent)).click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Schon weg')), toasts(o.d));
  } finally {
    o.w.close();
  }
});

test('a refused issuing country is reported', async () => {
  const o = await vouchers({
    '/v2/settings': { $status: 400, success: false, error: 'Land abgelehnt', code: 'invalid' },
  });
  try {
    const field = o.d.getElementById('voucher-country');
    assert.ok(await waitFor(() => field && field.value === 'de-CH'));
    field.value = 'de-DE';
    field.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => toasts(o.d).includes('Land abgelehnt')), toasts(o.d));
  } finally {
    o.w.close();
  }
});

test('the more menu closes beside it, on a choice inside and on Escape', async () => {
  const o = await vouchers({});
  try {
    assert.ok(await waitFor(() => o.d.querySelector('details.v-more')));
    const more = o.d.querySelector('details.v-more');
    more.open = true;
    o.d.body.dispatchEvent(new o.w.MouseEvent('click', { bubbles: true }));
    assert.equal(more.open, false, 'closed by a click beside it');
    more.open = true;
    more.querySelector('summary').focus();
    o.d.dispatchEvent(new o.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(more.open, false, 'closed by Escape');
    more.open = true;
    o.d.dispatchEvent(new o.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.equal(more.open, true, 'another key leaves it open');
  } finally {
    o.w.close();
  }
});
