/**
 * A set card with a gift says „Erhalten“ before its date, a bought one „Gekauft“: next to the badge
 * „Geschenk“ the word „Gekauft“ contradicted it.
 *
 * Counter-check: gridBuyText() back to `tText('detail.added')` for every single purchase → red at the gift's
 * word („Gekauft“ instead of „Erhalten“).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const card = (/** @type {string} */ number, /** @type {number} */ price) => ({
  set_number: number,
  name: `Set ${number.slice(0, 3)}`,
  theme: 'City',
  year: 2024,
  quantity: 1,
  acq_count: 1,
  avg_purchase_price: price,
  max_purchase_price: price,
  last_purchase: '2026-03-12',
});

test('a gift card says „Erhalten“, a bought one „Gekauft“', async () => {
  const { w, d } = await openUi({
    '/v2/sets': {
      success: true,
      total: 2,
      themes: [],
      sets: [card('10300-1', 0), card('21318-1', 199)],
    },
  });
  try {
    assert.ok(await waitFor(() => d.querySelectorAll('#gallery .sc').length === 2));
    /** @param {string} n */
    const word = n => d.querySelector(`#gallery .sc[data-arg="${n}"] .tile-date-word`)?.textContent;
    assert.equal(d.querySelector('#gallery .sc[data-arg="10300-1"] .gift-badge')?.textContent, 'Geschenk');
    assert.equal(word('10300-1'), 'Erhalten');
    assert.equal(word('21318-1'), 'Gekauft');
  } finally {
    w.close();
  }
});
