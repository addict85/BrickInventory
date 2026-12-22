/**
 * A purchase price of 0 is a gift on the real bundle in jsdom: tile, finances table and set detail say “gift” instead of a
 * percentage, and the purchase price stands as “0,00 €”.
 *
 * Counter-checks (measured on 30.10.2026, each made exactly its own case red):
 *   A  pnlBadge without the gift branch → red: “gift in tile, table
 *      and detail” (tile showed “+163.700,0 %”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
// jsdom formats “1.500 €” or “EUR 1’500” depending on the environment; compared without separators.
/** @param {string} s */
const num = s => {
  const o = s.replace(/[’'\s\u00a0]/g, '');
  return /,\d\d/.test(o) ? o.replace(/\./g, '').replace(/,/g, '.') : o;
};
const SETS = {
  '/v2/sets': {
    success: true,
    total: 2,
    themes: /** @type {unknown[]} */ ([]),
    sets: [
      {
        set_number: '10300-1',
        name: 'Back to the Future',
        year: 2022,
        theme: 'Icons / Modular Buildings Collection',
        quantity: 1,
        avg_purchase_price: 0,
        max_purchase_price: 0,
        purchase_total: 0,
        // The server no longer sends a percentage at purchase price 0; the tile must not show it even if it does.
        tile_price: 163.8,
        tile_pnl_pct: 1637000,
        tile_source: 'market',
        tile_value_total: 163.8,
      },
      {
        set_number: '21318-1',
        name: 'Tree House',
        year: 2019,
        theme: 'Ideas',
        quantity: 1,
        avg_purchase_price: 199.99,
        max_purchase_price: 199.99,
        purchase_total: 199.99,
        tile_price: 186.2,
        tile_pnl_pct: -6.9,
        tile_source: 'market',
        tile_value_total: 186.2,
      },
    ],
  },
  '/v2/finance/pnl': {
    success: true,
    currency: 'EUR',
    totals: { grand_total: '350', purchase: '199.99' },
    sets: /** @type {unknown[]} */ ([]),
  },
  '/v2/finance/valuation': {
    success: true,
    currency: 'EUR',
    totals: { min: '0', avg: '350', max: '0' },
    sets: [
      {
        set_number: '10300-1',
        name: 'Back to the Future',
        quantity: 1,
        purchase_price: 0,
        purchase_total: 0,
        avg_price: 163.8,
        value_total: 163.8,
        pnl_percent: /** @type {null} */ (null),
        acquisitions: [
          {
            id: 1,
            condition: 'N',
            quantity: 1,
            purchase_price: 0,
            purchase_total: 0,
            avg_price: 163.8,
            value_total: 163.8,
            pnl_percent: /** @type {null} */ (null),
          },
        ],
      },
    ],
  },
  '/v2/sets/10300-1': {
    success: true,
    set: { set_number: '10300-1', name: 'Back to the Future', year: 2022, quantity: 1 },
  },
  '/v2/sets/10300-1/acquisitions': {
    success: true,
    acquisitions: [{ id: 1, condition: 'N', quantity: 1, purchase_price: 0, created_at: '2026-06-01T10:00:00Z' }],
  },
  '/v2/sets/10300-1/price-history': {
    success: true,
    by_condition: { N: { market_price: 163.8, purchase_price: 0, pnl_percent: /** @type {null} */ (null) } },
  },
};

test('gift in tile, table and detail', async () => {
  const { w, d } = await openUi(SETS);
  try {
    await waitFor(() => /\d/.test(text(d.querySelector('[data-price-for="10300-1"]'))));
    const tile = text(d.querySelector('[data-price-for="10300-1"]'));
    // Since UI review 13 as a badge next to the condition, not in the price box.
    assert.match(
      text(d.querySelector('[data-price-for="10300-1"]').closest('.sc').querySelector('.sbadges')),
      /Geschenk/,
    );
    assert.doesNotMatch(tile, /%|Geschenk/, `Tile: ${tile}`);
    assert.match(
      text(d.querySelector('[data-price-for="21318-1"]')),
      /[−-]6[.,]9/,
      'the other set keeps its percentage',
    );

    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#fin-tbl tbody tr'));
    const row = d.querySelector('#fin-tbl tbody tr');
    assert.equal(text(row.querySelector('.fin-guv')), 'Geschenk');
    assert.match(num(text(row.querySelectorAll('.price-cell')[0])), /^(EUR)?0\.00(€)?$/);

    await switchTab(w, 'gallery');
    d.querySelector('#gallery [data-click="openModal"]').click();
    await waitFor(() => text(d.getElementById('m-market-rows')).includes('Geschenk'));
    // Since UX review 24 (N6) also in the purchase price row “gift” instead of “0,00 €”.
    assert.match(text(d.getElementById('m-acq-summary')), /Geschenk/, 'Purchase price in the detail');
    assert.doesNotMatch(
      num(text(d.getElementById('m-acq-summary'))),
      /0\.00/,
      'Purchase price in the detail as an amount',
    );
    assert.match(d.getElementById('m-img').getAttribute('src'), /set-placeholder\.svg$/);
  } finally {
    w.close();
  }
});
