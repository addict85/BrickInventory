/**
 * Whose market prices the set detail shows, in jsdom: both services ask to be named with a link wherever their
 * prices appear.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   B  priceSource() without the older service → red: “a history across a switch names both services”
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

/** The set detail with this price history; the links of its source line. @param {object} history */
async function namedSources(history) {
  const { w, d } = await openUi({
    '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
    '/v2/sets/21318-1': { success: true, set: SET },
    '/v2/sets/21318-1/price-history': {
      success: true,
      currency: 'EUR',
      history_new: [],
      history_used: [],
      chart: { x: [], values: [] },
      ...history,
    },
  });
  try {
    await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
    d.querySelector('#gallery [data-click="openModal"]').click();
    await waitFor(() => d.querySelector('#set-modal .price-source a'), 4000);
    return [...d.querySelectorAll('#set-modal .price-source a')].map(a => ({
      text: String(a.textContent),
      origin: new URL(a.href).origin,
    }));
  } finally {
    w.close();
  }
}

for (const [service, name, url] of [
  ['brickowl', 'Brick Owl', 'https://www.brickowl.com'],
  ['bricklink', 'BrickLink', 'https://www.bricklink.com'],
])
  test(`the set detail names the service with its link: ${name}`, async () => {
    const links = await namedSources({
      price_service: service,
      by_condition: { N: { purchase_price: 199.99, market_price: 190 } },
    });
    assert.equal(links.length, 1);
    assert.match(String(links[0]?.text), new RegExp(`^${name}`));
    assert.equal(links[0]?.origin, url);
  });

test('a history across a switch names both services', async () => {
  // Without a price today the older one is still drawn, so its service is still named.
  const links = await namedSources({
    price_service: 'brickowl',
    older_price_service: 'bricklink',
    by_condition: { N: { purchase_price: 199.99, market_price: null } },
  });
  assert.deepEqual(
    links.map(l => l.origin),
    ['https://www.brickowl.com', 'https://www.bricklink.com'],
  );
});
