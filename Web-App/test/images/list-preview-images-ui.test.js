/**
 * The minifigure tiles and the finance table request preview images, not the full resolution.
 *
 * Counter-checks (measured 10.11.2026, each alone, reverted):
 *   A  in minifigs.js the tile with imgUrl(…, false) (bundle rebuilt)
 *      → red: “minifigures and finances request preview images”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { openUi, switchTab, waitFor } = require('../helpers/ui');

test('minifigures and finances request preview images', async () => {
  // Full resolution at a display size of 36–100 px made the tiles visibly trickle in.
  const IMAGE = 'https://cdn.rebrickable.com/media/sets/fig-000123.jpg';
  const { w, d } = await openUi({
    '/v2/minifigs': {
      success: true,
      total: 1,
      figs: [{ fig_number: 'fig-000123', fig_name: 'Chewbacca', source: 'set', total_quantity: 1, image_url: IMAGE }],
    },
    '/v2/finance/valuation': {
      success: true,
      currency: 'EUR',
      condition: 'N',
      value_total: 1,
      foreign_currency_purchases: 0,
      totals: { min: '0', avg: '1', max: '0', qty_avg: '1' },
      sets: [
        {
          set_number: '10294-1',
          name: 'Titanic',
          quantity: 1,
          avg_price: 1,
          value_total: 1,
          from_cache: true,
          is_fallback: false,
          no_price: false,
          mixed: false,
          image_url: 'https://cdn.rebrickable.com/media/sets/10294-1.jpg',
          acquisitions: [],
        },
      ],
    },
  });
  try {
    await switchTab(w, 'minifigs');
    assert.ok(await waitFor(() => d.querySelector('#figs-list img')), 'no minifig tile');
    assert.match(d.querySelector('#figs-list img').getAttribute('src'), /^\/api\/v2\/img-proxy\?.*&thumb=1/);
    await switchTab(w, 'finance');
    assert.ok(await waitFor(() => d.querySelector('#fin-tbl .fin-image img')), 'no image in the finance table');
    assert.match(d.querySelector('#fin-tbl .fin-image img').getAttribute('src'), /^\/api\/v2\/img-proxy\?.*&thumb=1/);
  } finally {
    w.close();
  }
});
