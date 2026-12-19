/**
 * Recurring view parts stand in ONE place.
 *
 * Counter-checks (each alone, seen red): in detailRow `class="dv"` → `class="value"`, the skeleton rows
 * deleted in loadDisplay, or `display:flex` removed from `.dr` in styles.css → red:
 * “the building block creates the markup the stylesheets expect”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { buildTestBundle } = require('../helpers/bundle');
process.env.TEST_BUNDLE = buildTestBundle(
  'building-blocks',
  "import { detailRow, loadDisplay } from './components/components.js';\nwindow.__build = { detailRow, loadDisplay };\n",
);
const { openUi } = require('../helpers/ui');

test('the building block creates the markup the stylesheets expect', async () => {
  // Not the wording of the function but its result, on the bundle in jsdom.
  const { w, d } = await openUi();
  try {
    const host = d.createElement('div');
    host.innerHTML = String(w.__build.detailRow('Jahr', '2021')) + String(w.__build.loadDisplay(''));
    assert.equal(host.querySelector('.dr > .dl')?.textContent.trim(), 'Jahr');
    assert.equal(host.querySelector('.dr > .dv')?.textContent.trim(), '2021');
    assert.ok(host.querySelector('.load-skeleton[role="status"] .skeleton-row'), host.innerHTML);
    // And the stylesheet styles every class that comes out.
    const style = d.createElement('style');
    style.textContent = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'styles.css'), 'utf8');
    d.head.append(style);
    d.body.append(host);
    /** @param {string} sel */
    const display = sel => w.getComputedStyle(host.querySelector(sel)).display;
    assert.equal(display('.dr'), 'flex', 'styles.css does not lay out the detail row');
    assert.equal(w.getComputedStyle(host.querySelector('.skeleton-row')).height, '12px', 'no skeleton row style');
  } finally {
    w.close();
  }
});
