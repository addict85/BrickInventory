/**
 * The finance totals on the real bundle in jsdom: the sum of an area stands below that area, at the
 * bottom only the grand total, so no sum appears twice.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  totalsTable() again with area rows in the tbody → red: “finances: sum per area …”
 *      („Bereichssummen doppelt“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

/** @param {Element | null | undefined} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('finances: sum per area below the area, at the bottom only the grand total', async () => {
  const { w, d } = await openUi({
    '/v2/finance/valuation': {
      success: true,
      currency: 'EUR',
      totals: { min: '650', avg: '700', max: '760' },
      sets: [
        {
          set_number: '10294-1',
          name: 'Titanic',
          quantity: 1,
          purchase_price: 629,
          avg_price: 700,
          total_avg: '700',
          value_total: 700,
          acquisitions: [{ id: 1, condition: 'N', quantity: 1, purchase_price: 629, avg_price: 700, value_total: 700 }],
        },
      ],
    },
    '/v2/finance/parts-valuation': {
      success: true,
      currency: 'EUR',
      value_total: 0,
      parts: [
        {
          part_number: '3001',
          part_name: 'Brick 2 x 4',
          color_name: 'Red',
          quantity: 7,
          purchase_price: 9.99,
          avg_price: 0,
          acquisitions: [{ id: 3, condition: 'U', quantity: 7, purchase_price: 9.99 }],
        },
      ],
    },
  });
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#fin-tbl .dt-sum tfoot'));
    // Below everything only the grand total and the comparable pair, no section sum again.
    const bottom = [...d.querySelectorAll('#fin-tbl .dt-sum tbody tr')].map(text);
    assert.ok(
      bottom.every(r => /^Vergleichbar/.test(r)),
      `section totals twice: ${bottom}`,
    );
    assert.match(text(d.querySelector('#fin-tbl .dt-sum tfoot')), /^Total/);
    assert.ok(d.querySelector('[data-fin-kind="sets"] tfoot'), 'total below the sets is missing');
    assert.ok(d.querySelector('[data-fin-kind="parts"] tfoot'), 'total below the parts is missing');
  } finally {
    w.close();
  }
});
