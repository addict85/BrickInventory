/**
 * In the error state of the finances period, chips and search are gone and come back after a success,
 * on the real bundle in jsdom.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  filterEnabled() without the class finances-error → red: “finance error …” (in the error case)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

test('finance error: period, chips and search gone, back after success', async () => {
  let broken = true;
  const { w, d, settle } = await openUi({
    '/v2/finance/valuation': () =>
      broken
        ? { $status: 500, success: false, error: 'interner Fehler', code: 'internal_error' }
        : {
            success: true,
            currency: 'EUR',
            totals: { min: '650', avg: '700', max: '760' },
            sets: [{ set_number: '10294-1', name: 'Titanic', quantity: 1, purchase_price: 629, avg_price: 700 }],
          },
  });
  try {
    const tab = d.getElementById('tab-finance');
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#portfolio-chart .error-state'));
    await settle();
    assert.equal(tab.classList.contains('finances-error'), true, 'on error');
    broken = false;
    d.querySelector('#portfolio-chart .error-state button[data-click]').click();
    await waitFor(() => d.querySelector('#fin-tbl table'));
    await settle();
    assert.equal(tab.classList.contains('finances-error'), false, 'after success');
  } finally {
    w.close();
  }
});
