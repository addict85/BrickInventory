/**
 * Recurring view parts stand in ONE place.
 *
 * Counter-checks (measured 08.11.2026): in detailRow `class="dv"` →
 * `class="value"` or the skeleton rows deleted in loadDisplay → red:
 * “the building block creates the markup the stylesheets expect”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { buildTestBundle } = require('./helpers/bundle');
process.env.TEST_BUNDLE = buildTestBundle(
  'bausteine',
  "import { detailRow, loadDisplay } from './components.js';\nwindow.__build = { detailRow, loadDisplay };\n",
);
const { openUi } = require('./helpers/ui');

test('the building block creates the markup the stylesheets expect', async () => {
  // Not the wording of the function but its result, on the bundle in jsdom.
  const { w, d } = await openUi();
  try {
    const host = d.createElement('div');
    host.innerHTML = String(w.__build.detailRow('Jahr', '2021')) + String(w.__build.loadDisplay(''));
    assert.equal(host.querySelector('.dr > .dl')?.textContent.trim(), 'Jahr');
    assert.equal(host.querySelector('.dr > .dv')?.textContent.trim(), '2021');
    assert.ok(host.querySelector('.load-skeleton[role="status"] .skeleton-row'), host.innerHTML);
    // And the stylesheets know every class that comes out.
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    for (const rule of ['.dr', '.dl', '.dv', '.load-skeleton', '.skeleton-row'])
      assert.ok(new RegExp('\\' + rule + '[\\s,{:]').test(css), `styles.css does not know ${rule}`);
  } finally {
    w.close();
  }
});
