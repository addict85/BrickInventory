/**
 * Whose market prices the set detail shows, in jsdom: both services ask to be named with a link wherever their
 * prices appear.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  renderMarketRows() without priceSource() → red: “the set detail names the service with its link”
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
  added_at: '2026-11-01T10:00:00Z',
  instructions: /** @type {unknown[]} */ ([]),
};

for (const [service, name, url] of [
  ['brickowl', 'Brick Owl', 'https://www.brickowl.com'],
  ['bricklink', 'BrickLink', 'https://www.bricklink.com'],
])
  test(`the set detail names the service with its link: ${name}`, async () => {
    const { w, d } = await openUi({
      '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
      '/v2/sets/21318-1': { success: true, set: SET },
      '/v2/sets/21318-1/price-history': {
        success: true,
        currency: 'EUR',
        price_service: service,
        history_new: [],
        history_used: [],
        by_condition: { N: { purchase_price: 199.99, market_price: 190 } },
        chart: { x: [], values: [] },
      },
    });
    try {
      await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
      d.querySelector('#gallery [data-click="openModal"]').click();
      await waitFor(() => d.querySelector('#set-modal .price-source a'), 4000);
      const link = d.querySelector('#set-modal .price-source a');
      assert.match(String(link?.textContent), new RegExp(`^${name}`));
      assert.equal(new URL(link.href).origin, url);
    } finally {
      w.close();
    }
  });
