/**
 * Money fields read comma and dot: „149,95“ goes to the server as 149.95,
 * not as 149 (parseFloat cut off at the comma). What is not a number is reported
 * by the field and does not go out. Checked on the real bundle in jsdom via the
 * requests the UI sends.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  readAmount() in format.js replaced by parseFloat(roh) → all five
 *      red (149,95 → 149; 1,299 en → 1; „12,3,4“ sent; voucher 50)
 *   B  in amountFromField() the message on NaN removed (ok: true, wert: null)
 *      → red: “nonsense is reported at the field” (abc went out as null)
 *   C  group rule removed (a single separator always decimal) → red:
 *      “add set …” (1.299 de-DE → 1.299) and “English …” (1,299)
 *   D  amountForField() with en format instead of locale() → red: “purchase price dialog”
 *      (field showed 129.99 instead of 129,99)
 *   E  showSaved() removed in acqSave() → red: “purchase price dialog”
 *      (no marker „Gespeichert“)
 *   F  (13.11.2026) amountFromField() without the check for a minus → red:
 *      “nonsense is reported at the field” („-5“ was called „kein Betrag“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, tick, waitFor } = require('../helpers/ui');

/** @param {import('../helpers/ui').Ui} o @param {string | number | null} price */
async function setAcquire(o, price) {
  const { d, w, calls } = o;
  d.querySelector('[data-click="openCapture"][data-arg="set"]').click();
  await tick(10);
  d.getElementById('add-num').value = '10294-1';
  const field = d.getElementById('add-price');
  field.value = price;
  field.dispatchEvent(new w.Event('input', { bubbles: true }));
  const prior = calls.length;
  d.getElementById('btn-add').click();
  await tick(30);
  const a = calls.slice(prior).find((/** @type {{ url: string; }} */ x) => x.url.includes('/sets/add-stream'));
  const error = d.getElementById('add-price-error');
  return {
    sent: !!a,
    wert: a ? JSON.parse(a.body).purchase_price : undefined,
    error: error && !error.hidden ? error.textContent : '',
    field,
  };
}

test('add set: comma, dot and thousands', async () => {
  const o = await openUi({}, { browserLanguage: 'de-DE' });
  try {
    for (const [on, out] of [
      ['149,95', 149.95],
      ['149.95', 149.95],
      ['1.299,00', 1299],
      ['1.299', 1299],
      ["1'299.50", 1299.5],
      ['1 299,5', 1299.5],
      ['1,299.50', 1299.5],
      ['0,5', 0.5],
      ['79', 79],
      ['', null],
      ['  ', null],
    ]) {
      const r = await setAcquire(o, on);
      assert.equal(r.error, '', `„${on}“ reported: ${r.error}`);
      assert.equal(r.wert, out, `„${on}“ went out as ${r.wert}`);
    }
  } finally {
    o.w.close();
  }
});

test('English: comma as thousands, dot as decimal', async () => {
  const o = await openUi({}, { language: 'en', browserLanguage: 'en-GB' });
  try {
    for (const [on, out] of [
      ['1,299', 1299],
      ['149.95', 149.95],
      ['149,95', 149.95],
      ['1,299.95', 1299.95],
    ]) {
      const r = await setAcquire(o, on);
      assert.equal(r.wert, out, `„${on}“ went out as ${r.wert}`);
    }
  } finally {
    o.w.close();
  }
});

test('nonsense is reported at the field and not sent', async () => {
  const o = await openUi({}, { browserLanguage: 'de-DE' });
  try {
    for (const on of ['abc', '12,3,4', '-5', '1.29.9', '149,95€x', '1,2.3,4']) {
      const r = await setAcquire(o, on);
      assert.equal(r.sent, false, `„${on}“ went to the server`);
      // Readable, only negative: own text (UX check 20).
      assert.match(r.error, on === '-5' ? /^Der Kaufpreis kann nicht negativ sein\.$/ : /ist kein Betrag/, `„${on}“`);
      assert.equal(r.field.getAttribute('aria-invalid'), 'true');
    }
  } finally {
    o.w.close();
  }
});

test('voucher: amount with comma', async () => {
  const o = await openUi({ '/v2/vouchers': { success: true, vouchers: [] } }, { browserLanguage: 'de-DE' });
  try {
    await view(o.w, 'vouchers');
    o.d.getElementById('v-number').value = '6123-4567-8901';
    o.d.getElementById('v-amount').value = '50,50';
    const prior = o.calls.length;
    o.d.querySelector('[data-click="saveVoucher"]').click();
    await waitFor(() => o.calls.slice(prior).some(a => a.method === 'POST'));
    const a = o.calls.slice(prior).find(x => x.method === 'POST' && x.url.includes('/v2/vouchers'));
    assert.ok(a);
    assert.equal(JSON.parse(a.body).amount, 50.5);
  } finally {
    o.w.close();
  }
});

test("purchase price dialog: display in the language's form, comma saved, marker per row", async () => {
  /** @type {unknown[]} */
  const puts = [];
  const o = await openUi(
    {
      '/v2/sets/10294-1/acquisitions': (
        /** @type {string} */ _url,
        /** @type {import('../helpers/ui').UiRequest} */ opt,
      ) => {
        if (opt.method === 'PUT') return { success: true };
        return {
          success: true,
          acquisitions: [
            { id: 7, quantity: 1, condition: 'N', purchase_price: 129.99, created_at: '2026-06-01T10:00:00Z' },
          ],
          totals: { quantity: 1, amount: 129.99 },
        };
      },
      '/v2/sets/10294-1/acquisitions/7': (
        /** @type {string} */ _url,
        /** @type {import('../helpers/ui').UiRequest} */ opt,
      ) => {
        puts.push(JSON.parse(opt.body));
        return { success: true };
      },
    },
    { browserLanguage: 'de-DE' },
  );
  try {
    const button = o.d.createElement('button');
    button.dataset.click = 'openAcqModal';
    button.dataset.arg = '10294-1';
    o.d.body.append(button);
    button.click();
    await waitFor(() => o.d.getElementById('acq-price-7'));
    const field = o.d.getElementById('acq-price-7');
    assert.equal(field.value, '129,99');
    assert.equal(o.d.getElementById('acq-ok-7').hidden, true, 'marker visible before saving');
    field.value = '149,95';
    field.dispatchEvent(new o.w.FocusEvent('blur'));
    await waitFor(() => puts.length);
    assert.deepEqual(puts[0], { purchase_price: 149.95 });
    await waitFor(() => o.d.getElementById('acq-ok-7')?.hidden === false);
    assert.equal(o.d.getElementById('acq-ok-7').hidden, false, 'no „Gespeichert“ marker after saving');
    assert.match(o.d.getElementById('acq-ok-7').textContent, /Gespeichert/);
  } finally {
    o.w.close();
  }
});
