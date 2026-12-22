/**
 * A tile grid is one tab stop (WCAG 2.1.1, 2.4.3): Tab reaches the active tile's title button and then its
 * delete button, the next Tab leaves the grid; the arrow keys follow the visible columns, Home and End
 * jump to the ends; a link before the grid skips it. The delete button is a real, named button.
 *
 * Counter-checks (measured 11.12.2026, each alone, bundle rebuilt):
 *   A  roveGrids() no longer called in setHtml() (js/generic/dom.js) → red: “Tab: title, delete button, then out of
 *      the grid” (no tile is a tab stop) and “the link before the grid skips it”
 *   B  vertical() in js/core/roving-grid.js returns i ± 1 → red: “arrow keys follow the columns, Home and End the
 *      ends” (ArrowDown lands on the next tile; re-measured 22.12.2026 after columns() gave way to vertical())
 *   C  skipLink() not called → red: “the link before the grid skips it” and “Tab: title, delete button, then
 *      out of the grid” (no link to start from)
 *   D  the 'bim:delete-key' event dropped from js/core/roving-grid.js → red in delete-key-hint-browser.test.js
 *      “the Delete key names itself in the undo message”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const key = (/** @type {string} */ k, code = k, vk = 0) => ({ key: k, code, windowsVirtualKeyCode: vk });
const TAB = key('Tab', 'Tab', 9);
const active = `(() => { const e = document.activeElement;
  return e.matches('.tile-open') ? 'open ' + e.dataset.arg : e.matches('.delbtn') ? 'delete ' + e.dataset.arg
    : e.className || e.tagName; })()`;
const opens = `[...document.querySelectorAll('#gallery .tile-open')]`;

test('tile grid with the keyboard', { timeout: 180_000 }, async t => {
  const app = await startApp(t, { name: `raster_${process.pid}`, holding: patternCollection });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  const press = async (/** @type {ReturnType<typeof key>} */ k) => {
    await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 720, height: 900, deviceScaleFactor: 1, mobile: false });
  await until(`document.querySelectorAll('#gallery .sc').length >= 4`, 'collection');
  await settle();

  await t.test('Tab: title, delete button, then out of the grid', async () => {
    const stops = await b.evaluate(`${opens}.filter(e => e.tabIndex === 0).length`);
    assert.equal(stops, 1, 'exactly one tile is a tab stop');
    const first = await b.evaluate(`${opens}[0].dataset.arg`);
    await b.evaluate(`document.querySelector('#gallery .skip-list').focus(); true`);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await press(TAB);
      seen.push(await b.evaluate(active));
    }
    assert.deepEqual(seen.slice(0, 2), [`open ${first}`, `delete ${first}`]);
    assert.ok(!/^(open|delete) /.test(seen[2] ?? ''), `the third Tab stays in the grid: ${seen[2]}`);
    const del = await b.evaluate(`(() => { const d = document.querySelector('#gallery .delbtn');
      return { tag: d.tagName, name: d.getAttribute('aria-label'), hidden: d.closest('[aria-hidden="true"]') !== null }; })()`);
    assert.deepEqual(del, { tag: 'BUTTON', name: `${first} löschen`, hidden: false });
  });

  await t.test('arrow keys follow the columns, Home and End the ends', async () => {
    const layout =
      await b.evaluate(`(() => { const t = ${opens}.map(e => Math.round(e.closest('.sc').getBoundingClientRect().top));
      return { cols: t.filter(x => x === t[0]).length, n: t.length, args: ${opens}.map(e => e.dataset.arg) }; })()`);
    assert.ok(layout.cols > 1 && layout.n > layout.cols, `grid too small to test: ${JSON.stringify(layout)}`);
    await b.evaluate(`${opens}[0].focus(); true`);
    await press(key('ArrowRight', 'ArrowRight', 39));
    assert.equal(await b.evaluate(active), `open ${layout.args[1]}`);
    await press(key('ArrowLeft', 'ArrowLeft', 37));
    await press(key('ArrowDown', 'ArrowDown', 40));
    assert.equal(await b.evaluate(active), `open ${layout.args[layout.cols]}`, 'ArrowDown goes one row down');
    await press(key('End', 'End', 35));
    assert.equal(await b.evaluate(active), `open ${layout.args.at(-1)}`);
    await press(key('Home', 'Home', 36));
    assert.equal(await b.evaluate(active), `open ${layout.args[0]}`);
    assert.equal(await b.evaluate(`${opens}.filter(e => e.tabIndex === 0).length`), 1, 'the stop moved along');
  });

  await t.test('the link before the grid skips it', async () => {
    await b.evaluate(`document.querySelector('#gallery .skip-list').focus(); true`);
    assert.equal(await b.evaluate(`document.activeElement.textContent`), 'Liste überspringen');
    await press(key('Enter', 'Enter', 13));
    assert.equal(
      await b.evaluate(`document.activeElement === document.querySelector('#gallery .sgrid').nextElementSibling`),
      true,
      'Enter on the link does not land after the grid',
    );
  });
});
