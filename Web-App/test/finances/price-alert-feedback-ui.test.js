/**
 * Feedback of price alerts, real bundle in jsdom: in the set detail “abc” as threshold is an error at the field, not a
 * silent deletion, a set only present as used preselects “used”, and the field names the currency;
 * deleting an alert goes without a question and offers undo (restorable, js/components/deletion.js).
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in sendAlert the line with fieldError removed → red: “alert in the
 *      set detail” (DELETE instead of error message)
 *   B  in deleteAlert again confirm() → red: “delete alert without question,
 *      with undo”
 *   C  (22.11.2026, rule of js/components/deletion.js) deleteAlert again with confirmDelete before →
 *      red: “delete alert without question, with undo” (question opened)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick, view } = require('../helpers/ui');

const SN = '10305-1';
/** @param {import('../helpers/ui').Ui} o @param {string} path */
const remove = (o, path) => o.calls.filter(a => a.method === 'DELETE' && a.url.includes(path));

test('alert in the set detail', async () => {
  const o = await openUi(
    {
      [`/v2/sets/${SN}`]: {
        success: true,
        set: { set_number: SN, name: 'Burg', quantity: 1, conditions: ['U'], instructions: [] },
      },
      [`/v2/sets/${SN}/alert`]: { success: true, alerts: [] },
    },
    { browserLanguage: 'de-DE' },
  );
  try {
    const button = o.d.createElement('button');
    button.dataset.click = 'openModal';
    button.dataset.arg = SN;
    o.d.body.append(button);
    button.click();
    await waitFor(() => o.d.getElementById('m-alert-val'), 4000);
    assert.equal(o.d.getElementById('m-alert-cond').value, 'U', 'used set: used preselected');
    assert.match(o.d.getElementById('m-alert-val').getAttribute('aria-label'), /EUR/);
    const field = o.d.getElementById('m-alert-val');
    field.value = 'abc';
    field.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    await tick(30);
    assert.equal(remove(o, '/alert').length, 0, 'abc deleted the alert');
    const error = o.d.getElementById('m-alert-val-error');
    assert.ok(error && !error.hidden && error.textContent.trim(), 'no error at the field');
  } finally {
    o.w.close();
  }
});

test('delete alert without question, with undo', async () => {
  const alarm = {
    set_number: SN,
    name: 'Burg',
    condition: 'N',
    direction: 'below',
    threshold: 249,
    currency_code: 'EUR',
  };
  const o = await openUi(
    {
      '/v2/alerts': { success: true, alerts: [alarm] },
      [`/v2/sets/${SN}/alert`]: { success: true, alerts: [alarm] },
    },
    { browserLanguage: 'de-DE' },
  );
  let browserConfirm = 0;
  o.w.confirm = () => {
    browserConfirm++;
    return true;
  };
  try {
    await view(o.w, 'alerts');
    await waitFor(() => o.d.querySelector('#alerts-list [data-click="deleteAlert"]'));
    o.d.querySelector('#alerts-list [data-click="deleteAlert"]').click();
    assert.ok(await waitFor(() => remove(o, `/sets/${SN}/alert`).length === 1));
    assert.equal(browserConfirm, 0);
    assert.notEqual(
      o.d.getElementById('confirm-modal').classList.contains('open'),
      true,
      'Confirmation before something restorable',
    );
    const backward = await waitFor(
      () => [...o.d.querySelectorAll('#toasts button')].some(b => /Rückgängig/.test(b.textContent)),
      1500,
    );
    assert.ok(backward, 'no undo');
    [...o.d.querySelectorAll('#toasts button')].find(b => /Rückgängig/.test(b.textContent)).click();
    assert.ok(await waitFor(() => o.calls.some(a => a.method === 'PUT' && a.url.includes(`/sets/${SN}/alert`))));
    const body = JSON.parse(/** @type {import('../helpers/ui').UiCall} */ (o.calls.find(a => a.method === 'PUT')).body);
    assert.deepEqual(body, { direction: 'below', threshold: 249, condition: 'N' });
  } finally {
    o.w.close();
  }
});
