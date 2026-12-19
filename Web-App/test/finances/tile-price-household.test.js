/**
 * One tile, several owners — which price and which P&L does it show?
 *
 * Counter-checks (measured on 29.10.2026):
 *   A  in tileValues() with several rows take the last instead of the weighted
 *      one → red: “… weighted by quantity” (750 instead of 142.9)
 *   B  with one row pnl_pct before baseline_pnl_pct → red: “the server
 *      value stays” (1.1 instead of 77.7)
 *   C  tile_value_total from the rounded tile_price × quantity → red: “the market value of the
 *      quantity” (66.66 instead of 66.67); without the source check → red there too (0 instead of null)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('../helpers/sources').buildAndRequire();
const { tileValues } = _req('src/finances/setValue.js');
/** @param {object[]} lines @param {string} nr */
const tile = (lines, nr) =>
  tileValues(
    lines.map(row => ({
      purchase_price: /** @type {number | null} */ (null),
      pnl_pct: /** @type {number | null} */ (null),
      ...row,
    })),
  ).get(nr);

test('several owners: the tile price is weighted by quantity', () => {
  // The measured case without acquisition rows: two accounts, one set, 600 and 100.
  const k = tile(
    [
      { set_number: '75192-1', quantity: 1, baseline_price: 600, current_price: 850, baseline_pnl_pct: '41.7' },
      { set_number: '75192-1', quantity: 1, baseline_price: 100, current_price: 850, baseline_pnl_pct: '750.0' },
    ],
    '75192-1',
  );
  assert.equal(k.tile_pnl_pct, 142.9, '(600+100)/2 = 350 versus 850 — not the last row read');
  assert.equal(k.tile_price, 850, 'The market price is the same in both rows');
});

test('several owners with entered purchase prices: unchanged', () => {
  const k = tile(
    [
      { set_number: '75192-1', quantity: 1, baseline_price: 350, current_price: 850, baseline_pnl_pct: '142.9' },
      { set_number: '75192-1', quantity: 1, baseline_price: 350, current_price: 850, baseline_pnl_pct: '142.9' },
    ],
    '75192-1',
  );
  assert.equal(k.tile_pnl_pct, 142.9);
});

test('different quantities weigh differently', () => {
  // Three copies at 100, one at 500: (3·100 + 500)/4 = 200.
  const k = tile(
    [
      { set_number: '6346-1', quantity: 3, baseline_price: 100, current_price: 400, baseline_pnl_pct: '300.0' },
      { set_number: '6346-1', quantity: 1, baseline_price: 500, current_price: 400, baseline_pnl_pct: '-20.0' },
    ],
    '6346-1',
  );
  assert.equal(k.tile_pnl_pct, 100, 'weighted 200 versus 400; a plain average would yield 33.3 %');
});

test('one row: the server value stays', () => {
  const k = tile(
    [
      {
        set_number: '21318-1',
        quantity: 2,
        baseline_price: 7,
        current_price: 400,
        pnl_pct: '1.1',
        baseline_pnl_pct: '77.7',
      },
    ],
    '21318-1',
  );
  assert.equal(k.tile_pnl_pct, 77.7, 'With one row nothing is recomputed — otherwise this would say 5614.3 %');
});

test('without purchase price and without market price there is no percentage and no amount', () => {
  const k = tile(
    [
      { set_number: '10290-1', quantity: 1, baseline_price: null, current_price: 0, baseline_pnl_pct: null },
      { set_number: '10290-1', quantity: 1, baseline_price: null, current_price: 0, baseline_pnl_pct: null },
    ],
    '10290-1',
  );
  assert.deepEqual(k, { tile_price: null, tile_pnl_pct: null, tile_source: null, tile_value_total: null });
});

test('the market value of the quantity is rounded once, from the unrounded unit price', () => {
  const k = tile([{ set_number: '6346-1', quantity: 2, baseline_price: 30, current_price: 33.3333 }], '6346-1');
  assert.equal(k.tile_price, 33.33);
  assert.equal(k.tile_value_total, 66.67, 'not 33.33 × 2');
  const bought = tile([{ set_number: '6346-1', quantity: 2, purchase_price: 30, current_price: 0 }], '6346-1');
  assert.equal(bought.tile_source, 'purchase');
  assert.equal(bought.tile_value_total, null, 'a purchase price is no market value');
});
