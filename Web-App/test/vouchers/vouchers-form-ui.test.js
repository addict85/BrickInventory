/**
 * The vouchers part in jsdom (views/vouchers/): the form names every gap at once, creates and edits
 * a card, puts a server refusal at its field and fills in what a PDF yielded; the balance lookup
 * waits out the server's spacing and stops the whole run at the bot protection.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  saveVoucher() checks only the number again (amount left out of `empty`) → red: “an empty form
 *      names number and amount, nothing is sent”
 *   B  VOUCHER_FIELDS without number_invalid → red: “a refused number stands at its field”
 *   C  editVoucher() no longer sets vouchersState.edited → red: “editing fills the form and saves
 *      with PUT” (POST instead of PUT)
 *   D  fillFromPdf() not called on 422 → red: “a PDF that yields only part fills in what it read”
 *   E  queryBalance() no longer retries on reason `abstand` → red: “one card waits out the spacing
 *      and reports the balance”
 *   F  queryOneBalance() returns 'failed' for bot protection → red: “query all stops at the bot
 *      protection” (the third card is asked)
 *   G  copyVoucher() copies the grouped number → red: “number and PIN are copied raw, by hand when the
 *      clipboard refuses”; the execCommand fallback removed → red: the same test
 *   H  (16.12.2026) #v-pin back to type="text" → red: “a new card is created …” (PIN masked); the
 *      toggleSecret call in clearForm() removed → red: the same test (PIN still revealed after saving)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor } = require('../helpers/ui');

/** @param {number} id */
const card = (id, o = {}) => ({
  id,
  number: `61234567890${id}`,
  pin: '4711',
  amount: 50,
  currency: 'CHF',
  has_pdf: true,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  balance_checked_at: /** @type {null} */ (null),
  ...o,
});

const SETTINGS = { success: true, settings: { currency: 'CHF', language: 'de', voucher_country: 'de-CH' } };

/** @param {object} answers @param {object[]} list */
async function vouchers(answers, list = []) {
  const o = await openUi({
    '/v2/settings/raw': SETTINGS,
    '/v2/vouchers': (/** @type {string} */ _url, /** @type {import('../helpers/server').TestRequest} */ req) =>
      req.method === 'POST' ? { success: true, voucher: card(9) } : { success: true, vouchers: list },
    ...answers,
  });
  await view(o.w, 'vouchers');
  // The placeholder rows (components/view-frame.js) stand there before the list.
  const shown = () => o.d.getElementById('vouchers-list');
  assert.ok(
    await o.waitFor(() => shown()?.childElementCount > 0 && !shown()?.querySelector('.skeleton-list')),
    'the list arrived',
  );
  return o;
}

/** @param {import('../helpers/ui').UiDocument} d */
const toasts = d => d.getElementById('toasts').textContent;
const save = (/** @type {import('../helpers/ui').UiDocument} */ d) =>
  d.querySelector('#tab-vouchers [data-click="saveVoucher"]').click();

test('an empty form names number and amount, nothing is sent', async () => {
  const { w, d, calls } = await vouchers({});
  try {
    save(d);
    assert.ok(await waitFor(() => d.getElementById('v-amount').getAttribute('aria-invalid') === 'true'), 'amount');
    assert.equal(d.getElementById('v-number').getAttribute('aria-invalid'), 'true', 'number');
    assert.equal(d.activeElement?.id, 'v-number', 'the first gap has the focus');
    assert.ok(!calls.some(c => c.method === 'POST' && c.url.endsWith('/v2/vouchers')), 'nothing sent');
  } finally {
    w.close();
  }
});

test('a new card is created and the form starts over', async () => {
  const { w, d, calls } = await vouchers({});
  try {
    d.getElementById('v-number').value = ' 6123 4567 8901 ';
    d.getElementById('v-pin').value = '0815';
    const pin = d.getElementById('v-pin');
    const eye = d.querySelector('[data-click="toggleSecret"][data-arg="v-pin"]');
    assert.equal(pin.type, 'password', 'PIN masked');
    eye.click();
    assert.equal(pin.type, 'text', 'PIN revealed');
    assert.equal(eye.getAttribute('aria-pressed'), 'true');
    assert.equal(eye.getAttribute('aria-label'), 'PIN anzeigen');
    d.getElementById('v-amount').value = '25.50';
    d.getElementById('v-currency').value = 'EUR';
    d.getElementById('v-currency').dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(d.getElementById('v-currency-hint').hidden, false, 'a Swiss card is in CHF');
    save(d);
    assert.ok(await waitFor(() => toasts(d).includes('gespeichert')), toasts(d));
    const sent = calls.find(c => c.method === 'POST' && c.url.endsWith('/v2/vouchers'));
    assert.ok(sent);
    assert.deepEqual(JSON.parse(sent.body), { number: '6123 4567 8901', pin: '0815', amount: 25.5, currency: 'EUR' });
    assert.equal(d.getElementById('v-number').value, '', 'form emptied');
    assert.equal(pin.type, 'password', 'the next PIN is masked again');
    assert.equal(eye.getAttribute('aria-pressed'), 'false');
    assert.equal(d.getElementById('v-currency').value, 'CHF', 'back to the country’s currency');
  } finally {
    w.close();
  }
});

test('a refused number stands at its field', async () => {
  const { w, d } = await vouchers({
    '/v2/vouchers': (/** @type {string} */ _url, /** @type {import('../helpers/server').TestRequest} */ req) =>
      req.method === 'POST'
        ? { $status: 400, success: false, code: 'number_invalid', error: 'Die Nummer stimmt nicht.' }
        : { success: true, vouchers: /** @type {unknown[]} */ ([]) },
  });
  try {
    d.getElementById('v-number').value = '12';
    d.getElementById('v-amount').value = '10';
    save(d);
    assert.ok(await waitFor(() => d.getElementById('v-number').getAttribute('aria-invalid') === 'true'), 'marked');
    assert.match(d.getElementById('voucher-form-card').textContent, /Die Nummer stimmt nicht\./);
  } finally {
    w.close();
  }
});

test('editing fills the form and saves with PUT', async () => {
  const { w, d, calls } = await vouchers({ '/v2/vouchers/3': { success: true, voucher: card(3) } }, [
    card(3, { amount: 40, currency: 'EUR' }),
  ]);
  try {
    assert.match(d.getElementById('vouchers-list').textContent, /6123 4567 8903/, 'the number in groups of four');
    d.querySelector('#vouchers-list [data-click="editVoucher"]').click();
    assert.equal(d.getElementById('v-number').value, '612345678903');
    assert.equal(d.getElementById('v-currency').value, 'EUR');
    assert.equal(d.getElementById('v-cancel').hidden, false);
    assert.equal(d.getElementById('vouchers-form-title').textContent.trim(), 'Gutschein ändern');
    d.getElementById('v-amount').value = '35';
    save(d);
    assert.ok(await waitFor(() => calls.some(c => c.method === 'PUT')), 'PUT sent');
    const put = calls.find(c => c.method === 'PUT');
    assert.ok(put);
    assert.ok(put.url.endsWith('/v2/vouchers/3'));
    assert.equal(JSON.parse(put.body).amount, 35);
    assert.ok(await waitFor(() => d.getElementById('v-cancel').hidden), 'back to a new card');
  } finally {
    w.close();
  }
});

test('a PDF that yields only part fills in what it read', async () => {
  const { w, d, calls } = await vouchers({
    '/v2/vouchers/pdf': {
      $status: 422,
      success: false,
      code: 'amount_invalid',
      error: 'unvollständig',
      parsed: { number: '6000111122223333', currency: 'EUR' },
    },
  });
  try {
    const field = d.getElementById('v-pdf');
    Object.defineProperty(field, 'files', { value: [new w.File(['%PDF'], 'karte.pdf', { type: 'application/pdf' })] });
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(d.getElementById('v-pdf-name').textContent, 'karte.pdf', 'the chosen file is named');
    save(d);
    assert.ok(await waitFor(() => d.getElementById('v-number').value === '6000111122223333'), 'number from the PDF');
    assert.equal(d.getElementById('v-currency').value, 'EUR');
    assert.ok(
      calls.some(c => c.method === 'POST' && c.url.endsWith('/v2/vouchers/pdf')),
      'the file went to the server',
    );
  } finally {
    w.close();
  }
});

test('one card waits out the spacing and reports the balance', async () => {
  let asked = 0;
  const { w, d } = await vouchers(
    {
      '/v2/vouchers/3/balance': () =>
        ++asked === 1
          ? {
              $status: 429,
              success: false,
              code: 'balance_interval',
              reason: 'abstand',
              waitSeconds: 1,
              error: 'Bitte warten',
            }
          : {
              success: true,
              voucher: card(3, { amount: 12.5 }),
              displayed: 'CHF 12.50',
              currency_changed: false,
              removed: false,
            },
    },
    [card(3)],
  );
  try {
    d.querySelector('#vouchers-list [data-click="queryBalance"]').click();
    assert.ok(
      await waitFor(() => /warte|Warte|\d/.test(d.getElementById('vouchers-balance-status').textContent)),
      'counting down',
    );
    assert.ok(await waitFor(() => toasts(d).includes('CHF 12.50'), 4000), toasts(d));
    assert.equal(asked, 2, 'asked again after waiting');
    assert.equal(d.getElementById('vouchers-balance-status').textContent, '');
  } finally {
    w.close();
  }
});

test('query all stops at the bot protection', async () => {
  /** @type {number[]} */
  const asked = [];
  /** @param {number} id */
  const answer = id => () => {
    asked.push(id);
    return id === 1
      ? {
          success: true,
          voucher: card(1, { amount: 0 }),
          displayed: /** @type {null} */ (null),
          currency_changed: true,
          removed: true,
        }
      : {
          $status: 429,
          success: false,
          code: 'balance_bot_protection',
          reason: 'botschutz',
          error: 'LEGO blockt gerade',
        };
  };
  const { w, d } = await vouchers(
    {
      '/v2/vouchers/1/balance': answer(1),
      '/v2/vouchers/2/balance': answer(2),
      '/v2/vouchers/3/balance': answer(3),
      '/v2/vouchers/1/restore': { success: true, voucher: card(1) },
    },
    [card(1), card(2), card(3), card(4, { pin: null })],
  );
  try {
    d.querySelector('#tab-vouchers [data-click="queryAllBalances"]').click();
    // The removed card's toast (a success) replaces the bot protection's error.
    assert.ok(await waitFor(() => toasts(d).includes('leerer Gutschein entfernt')), toasts(d));
    assert.deepEqual(asked, [1, 2], 'no card after the wall, none without a PIN');
    assert.doesNotMatch(toasts(d), /abgefragt,/, 'the run did not go on to its end');
    assert.equal(d.getElementById('vouchers-balance-status').textContent, '');
    assert.match(toasts(d), /Währung/, 'a changed currency is said');
    const undo = [...d.querySelectorAll('#toasts button')].find(b => b.textContent.includes('Rückgängig'));
    assert.ok(undo, 'the removed card can come back');
    undo.click();
    assert.ok(await waitFor(() => toasts(d).includes('Wiederhergestellt')), toasts(d));
  } finally {
    w.close();
  }
});

test('number and PIN are copied raw, by hand when the clipboard refuses', async () => {
  let copied = '';
  let refuse = false;
  const o = await openUi(
    {
      '/v2/settings/raw': SETTINGS,
      '/v2/vouchers': { success: true, vouchers: [card(3, { number: '…8903', pin: '•••' })] },
      '/v2/vouchers/3/plaintext': { success: true, id: 3, number: '612345678903', pin: '4711' },
    },
    {
      before: win => {
        Object.defineProperty(win.navigator, 'clipboard', {
          value: {
            writeText: async (/** @type {string} */ v) => {
              if (refuse) throw new Error('denied');
              copied = v;
            },
          },
        });
        win.document.execCommand = (/** @type {string} */ cmd) => {
          copied = `fallback:${win.document.querySelector('.copy-buffer')?.value}`;
          return cmd === 'copy';
        };
      },
    },
  );
  const { w, d } = o;
  try {
    await view(w, 'vouchers');
    assert.ok(await waitFor(() => d.querySelector('.voucher-row')), 'the list arrived');
    d.querySelector('[data-click="copyVoucher"][data-arg2="number"]').click();
    assert.ok(await waitFor(() => toasts(d).includes('Gutscheinnummer kopiert')), toasts(d));
    assert.equal(copied, '612345678903', 'without the reading spaces');
    refuse = true;
    d.querySelector('[data-click="copyVoucher"][data-arg2="pin"]').click();
    assert.ok(await waitFor(() => toasts(d).includes('PIN kopiert')), toasts(d));
    assert.equal(copied, 'fallback:4711', 'through the hidden field');
    assert.equal(d.querySelector('.copy-buffer'), null, 'the field is gone again');
  } finally {
    w.close();
  }
});
