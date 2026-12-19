/**
 * The Delete key on a focused tile deletes without a question (undo and trash exist). The undo message
 * then names the key, so an accidental press explains itself; a delete with the mouse does not.
 *
 * Counter-checks (measured 06.12.2026, each alone, bundle rebuilt):
 *   A  (11.12.2026) js/core/roving-grid.js without the 'bim:delete-key' event → red: “the Delete key names itself in the undo
 *      message” (message without „(Entf-Taste)“)
 *   B  deleteRestorable() without resetting the mark → red: “a delete with the mouse …” (hint again)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const DELETE = { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 };
const toasts = `[...document.querySelectorAll('#toasts .toast')].map(e => e.querySelector('.toast-text')?.textContent.trim() ?? e.textContent.trim())`;

test('delete with the Delete key', { timeout: 180_000 }, async t => {
  const app = await startApp(t, { name: `entftaste_${process.pid}`, holding: patternCollection });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();

  await t.test('the Delete key names itself in the undo message', async () => {
    await b.evaluate(`document.querySelector('#gallery .sc .tile-open[aria-keyshortcuts="Delete"]').focus(); true`);
    await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...DELETE });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...DELETE });
    await until(`${toasts}.some(x => /gelöscht|deleted/.test(x))`, 'undo message');
    const all = await b.evaluate(toasts);
    assert.ok(
      all.some((/** @type {string} */ x) => /gelöscht \(Entf-Taste\)|deleted \(Delete key\)/.test(x)),
      JSON.stringify(all),
    );
    assert.equal(await b.evaluate(`!!document.querySelector('#toasts .toast-action')`), true, 'undo missing');
    await b.evaluate(`document.querySelectorAll('#toasts .toast').forEach(e => e.remove()); true`);
  });

  await t.test('a delete with the mouse has no hint', async () => {
    await settle();
    await b.evaluate(`document.querySelector('#gallery .sc .delbtn').click(); true`);
    await until(`${toasts}.some(x => /gelöscht|deleted/.test(x))`, 'undo message');
    const all = await b.evaluate(toasts);
    assert.ok(!all.some((/** @type {string} */ x) => /Entf-Taste|Delete key/.test(x)), JSON.stringify(all));
  });
});
