/**
 * The theme of a set is shown complete, not cut after twelve characters, on the real bundle in jsdom.
 *
 * Counter-checks (measured on 30.10.2026, each made exactly its own case red):
 *   A  smeta-text again with substring(0,12) → red: “theme complete”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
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

test('theme complete', async () => {
  const { w, d } = await openUi(SETS);
  try {
    await waitFor(() => d.querySelector('#gallery .smeta-text'));
    const theme = d.querySelector('[data-arg="10300-1"] .smeta-text');
    assert.match(text(theme), /Icons \/ Modular Buildings Collection$/);
    assert.equal(theme.getAttribute('title'), 'Icons / Modular Buildings Collection');
  } finally {
    w.close();
  }
});
