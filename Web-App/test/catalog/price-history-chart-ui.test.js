/**
 * The price history shows the purchase price as a point, not as the start of the curve, on the real bundle in jsdom.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  filter on purchase days removed in priceChartSVG → red: “price history”
 *      (curve with 3 instead of 2 points)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');
const SET = {
  set_number: '21318-1',
  name: 'Tree House',
  theme: 'Ideas',
  year: 2019,
  quantity: 1,
  conditions: ['N'],
  avg_purchase_price: 199.99,
  last_purchase: '2026-06-01T10:00:00Z',
  added_at: '2026-11-01T10:00:00Z',
  instructions: /** @type {unknown[]} */ ([]),
};

test('price history: purchase price as a point, not as the start of the curve', async () => {
  const pastEntries = [
    { recorded_at: '2026-06-01', avg_price: 199.99, is_purchase_price: true },
    { recorded_at: '2026-09-01', avg_price: 186 },
    { recorded_at: '2026-10-01', avg_price: 190 },
  ];
  const { w, d } = await openUi({
    '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
    '/v2/sets/21318-1': { success: true, set: SET },
    '/v2/sets/21318-1/price-history': {
      success: true,
      currency: 'EUR',
      history_new: pastEntries,
      history_used: [],
      by_condition: { N: { purchase_price: 199.99, market_price: 190 } },
      chart: {
        x: pastEntries.map(h => h.recorded_at),
        values: [
          { name: 'N', firstRealIndex: 0, values: pastEntries.map(h => ({ x: h.recorded_at, y: h.avg_price })) },
        ],
      },
    },
  });
  try {
    await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
    d.querySelector('#gallery [data-click="openModal"]').click();
    await waitFor(() => d.querySelector('#set-modal svg.chart-price'), 4000);
    const line = d.querySelector('#set-modal svg.chart-price polyline');
    assert.equal(line.getAttribute('points').trim().split(/\s+/).length, 2, 'purchase price in the market curve');
    assert.equal(d.querySelectorAll('#set-modal .purchase-dot').length, 1);
  } finally {
    w.close();
  }
});
