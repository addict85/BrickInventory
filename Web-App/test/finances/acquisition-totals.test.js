/**
 * The total row under a list of purchases: sum and per-piece average come from the server, so that
 * neither client adds or divides money (the app's own averagePaid() is gone).
 *
 * Counter-checks (01.12.2026):
 *   A  average over all pieces instead of the priced ones → red: “weighted by quantity” (0.5647
 *      instead of 0.80)
 *   B  amount summed in floating point again → red: “to the cent” (33.980000000000004)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('../helpers/sources').buildAndRequire();
const { acquisitionTotals } = _req('src/inventory/acquisitions.js');

test('weighted by quantity, purchases without a price left out', () => {
  const t = acquisitionTotals([
    { quantity: 8, unit_price: 0.96 },
    { quantity: 4, unit_price: 0.48 },
    { quantity: 5, unit_price: null },
  ]);
  assert.deepEqual(t, { quantity: 17, amount: 9.6, average_price: 0.8, priced_rows: 2 });
});

test('to the cent, without floating-point remainders', () => {
  const t = acquisitionTotals([
    { quantity: 1, purchase_price: 11.3 },
    { quantity: 1, purchase_price: 11.34 },
    { quantity: 1, purchase_price: 11.34 },
  ]);
  assert.equal(t.amount, 33.98);
  assert.equal(t.average_price, 11.3267);
});

test('without any price there is neither sum nor average', () => {
  assert.deepEqual(acquisitionTotals([{ quantity: 3, unit_price: null }]), {
    quantity: 3,
    amount: null,
    average_price: null,
    priced_rows: 0,
  });
});
