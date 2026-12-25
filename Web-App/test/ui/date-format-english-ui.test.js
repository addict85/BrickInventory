/**
 * Dates in English carry month names instead of ambiguous numbers, on the real bundle in jsdom.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  fmtDate in English again 2-digit numeric → red: “date in English”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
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

test('date in English with month names', async () => {
  const { w, d } = await openUi(
    { '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] } },
    { language: 'en' },
  );
  try {
    await waitFor(() => d.querySelector('#gallery .tile-date'));
    assert.match(text(d.querySelector('#gallery .tile-date')), /\b(1 Jun 2026|Jun 1, 2026)\b/);
  } finally {
    w.close();
  }
});
