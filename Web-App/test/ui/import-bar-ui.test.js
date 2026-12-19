/**
 * The import bar in the page header: once the CSV import is minimized it is the only way back to log,
 * cancel and result, so it is a real button with state and the bar a progressbar. Real bundle in jsdom.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  #import-bar-button back to a <span data-click> in views/shell/header.html → red: “the bar is a button
 *      that opens the progress” (no button)
 *   B  importBarExpanded() not called in importBarToggle() → red: the same test (aria-expanded stays false)
 *   C  aria-valuenow not set in importBarHeader() → red: “the fill is a progressbar with its value”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const RUNNING = {
  success: true,
  status: 'running',
  total: 8,
  done: 3,
  current: '10200-1',
  ok: 3,
  warn: 0,
  err: 0,
  results: /** @type {unknown[]} */ ([]),
};

test('the import bar in the header', async t => {
  const { w, d } = await openUi({ '/v2/sets/import/csv/status': RUNNING });
  t.after(() => w.close());
  const bar = d.getElementById('global-import-bar');
  assert.ok(
    await waitFor(() => !bar.hidden && /3\/8/.test(d.getElementById('import-bar-text').textContent), 15_000),
    'bar',
  );

  await t.test('the fill is a progressbar with its value', () => {
    const p = d.getElementById('import-bar-progress');
    assert.equal(p.getAttribute('role'), 'progressbar');
    assert.equal(p.getAttribute('aria-valuenow'), '38');
    assert.equal(p.getAttribute('aria-label'), 'CSV-Import');
  });

  await t.test('the bar is a button that opens the progress', async () => {
    const b = d.getElementById('import-bar-button');
    assert.equal(b?.tagName, 'BUTTON');
    assert.equal(b.getAttribute('aria-controls'), 'progress-overlay');
    assert.equal(b.getAttribute('aria-expanded'), 'false');
    assert.match(b.textContent.replace(/\s+/g, ' ').trim(), /^CSV-Import 3\/8/);
    b.click();
    assert.ok(await waitFor(() => d.getElementById('progress-overlay').classList.contains('open')), 'dialog');
    assert.equal(b.getAttribute('aria-expanded'), 'true');
  });
});
