/**
 * Adding a set number the catalog does not know asks first and creates only after the answer, on the real bundle in jsdom.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  `if (await checkUnknown(num)) return;` removed in addSet() → red:
 *      “unknown set number” (creates immediately)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('unknown set number: ask first, then create', async () => {
  const { w, d, calls } = await openUi({
    '/v2/catalog/sets/99999-1': {
      $status: 404,
      success: false,
      code: 'set_not_in_catalog',
      error: 'Set nicht im Katalog',
    },
  });
  try {
    d.querySelector('button[data-click="openCapture"][data-arg="set"]').click();
    d.getElementById('add-num').value = '99999';
    d.getElementById('btn-add').click();
    await waitFor(() => !d.getElementById('add-unknown').hidden);
    assert.match(text(d.getElementById('add-unknown')), /99999-1 ist im Katalog \(noch\) unbekannt/);
    assert.equal(text(d.getElementById('btn-add')), 'Trotzdem anlegen');
    assert.equal(
      calls.some(a => a.url.includes('add-stream')),
      false,
      'created without a confirmation prompt',
    );
    d.getElementById('btn-add').click();
    await waitFor(() => calls.some(a => a.url.includes('add-stream')));
    assert.ok(
      calls.some(a => a.url.includes('add-stream')),
      'not created after the confirmation',
    );
  } finally {
    w.close();
  }
});
