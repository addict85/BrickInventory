/**
 * The Rebrickable banner appears only in the collection and the catalog, on the real bundle in jsdom with styles.css.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  rule body:not(:has(…)) #rb-hint removed → red: “Rebrickable banner …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

const STYLE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'styles.css'), 'utf8');
const withStyle = (/** @type {import('../helpers/ui').UiWindow} */ w) =>
  w.document.addEventListener('DOMContentLoaded', () => {
    const s = w.document.createElement('style');
    s.textContent = STYLE;
    w.document.head.append(s);
  });
/** @param {import('../helpers/ui').UiWindow} w @param {Element | null} e */
const closed = (w, e) => {
  for (let x = e; x && x.nodeType === 1; x = x.parentElement) if (w.getComputedStyle(x).display === 'none') return true;
  return false;
};

test('Rebrickable banner only in collection and catalog', async () => {
  const o = await openUi(
    { '/v2/settings/raw': { success: true, settings: { currency: 'EUR', language: 'de', rebrickable_api_key: '' } } },
    { before: withStyle },
  );
  try {
    const band = o.d.getElementById('rb-hint');
    await waitFor(() => !band.hidden, 2000);
    assert.equal(closed(o.w, band), false, 'collection');
    for (const [tab, hidden] of /** @type {[string, boolean][]} */ ([
      ['finance', true],
      ['wanted', true],
      ['catalog', false],
      ['parts', false],
    ])) {
      await switchTab(o.w, tab);
      assert.equal(closed(o.w, band), hidden, tab);
    }
  } finally {
    o.w.close();
  }
});
