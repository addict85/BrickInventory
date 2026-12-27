/**
 * A price alert is created in its own view, on the real bundle in jsdom.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  createAlert without the -1 addition → red: “create price alert in its view”
 *   B  showAccess() not called → red: “without BrickLink access …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor } = require('../helpers/ui');

test('create price alert in its view', async () => {
  const { w, d, calls } = await openUi({ '/v2/alerts': { success: true, alerts: [] } });
  try {
    await view(w, 'alerts');
    d.getElementById('alert-new-set').value = '10294';
    d.getElementById('alert-new-price').value = '599,90';
    d.getElementById('alert-new-button').click();
    await waitFor(() => calls.some(a => a.method === 'PUT' && a.url.includes('/alert')));
    const callFn = calls.find(a => a.method === 'PUT' && a.url.includes('/alert'));
    assert.ok(callFn);
    assert.match(callFn.url, /\/v2\/sets\/10294-1\/alert$/);
    assert.deepEqual(JSON.parse(callFn.body), { direction: 'below', threshold: 599.9, condition: 'N' });
  } finally {
    w.close();
  }
});

test('without BrickLink access no alarm can be created, and the ones there wait', async () => {
  const alarm = { id: 1, set_number: '10294-1', name: 'Titanic', condition: 'N', direction: 'below', threshold: 500 };
  const { w, d } = await openUi({
    '/v2/alerts': {
      success: true,
      bricklink_access: false,
      alerts: [
        { ...alarm, currency_code: 'CHF', triggered: false, last_triggered_at: null, last_price: null, owns: true },
      ],
    },
  });
  try {
    await view(w, 'alerts');
    assert.ok(await waitFor(() => !d.getElementById('alert-no-access').hidden), 'the reason stands on the page');
    assert.match(d.getElementById('alert-no-access').textContent, /kann ein Preisalarm nie auslösen/);
    assert.equal(d.getElementById('alert-new-fields').hidden, true, 'the fields are gone');
    assert.match(d.getElementById('alerts-list').textContent, /wartet auf Marktpreise/);
  } finally {
    w.close();
  }
});
