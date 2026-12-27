/**
 * Set number fields offer the right keyboard on the phone and do not capitalise, in real Chrome, in the household (patternHousehold, sub-account with a long name).
 *
 * Counter-checks (measured 13.11.2026, each alone, bundle rebuilt):
 *   A  #add-num again inputmode="numeric" without autocapitalize → red: “set number fields”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { bricklinkAccess, patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function setNumberFields(_t, a) {
  const { b } = a;
  // Pages and the add-set dialog come with their parts: open each once so its field exists.
  const before = await b.evaluate('location.hash');
  await a.openView('wanted', 'merkliste');
  await a.openView('partslist', 'bauliste');
  await a.openView('gallery', 'sammlung');
  await b.evaluate(`document.querySelector('[data-click="openCapture"][data-arg="set"]').click(); true`);
  await a.until(`!!document.getElementById('add-num')`, 'add-set dialog');
  await b.evaluate(CLOSE);
  await b.evaluate(`location.hash = '#/alarme'; true`);
  await a.until(`!!document.getElementById('alert-new-set')`, 'alerts page');
  const fields =
    await b.evaluate(`['add-num', 'mk-num', 'pl-setnr', 'alert-new-set'].map(id => { const f = document.getElementById(id);
    return [id, f.inputMode || '', f.getAttribute('autocapitalize'), f.getAttribute('autocorrect'), f.spellcheck]; })`);
  for (const [id, mode, large, correction, spelling] of fields) {
    assert.notEqual(mode, 'numeric', `${id}: numeric keyboard without hyphen and letters`);
    assert.equal(large, 'off', `${id}: Grossschreibung`);
    assert.equal(correction, 'off', `${id}: Autokorrektur`);
    assert.equal(spelling, false, `${id}: spell check`);
  }
  await b.evaluate(`location.hash = ${JSON.stringify(before)}; true`);
}

test('set number fields', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, {
    name: `r20_pruefer_${process.pid}`,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      // Without BrickLink access the alarm page shows no fields.
      await bricklinkAccess();
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['set number fields', setNumberFields]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
