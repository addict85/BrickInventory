/**
 * The Del key on a focused card does what its delete cross does, in the real browser, in the household.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  (11.12.2026) Delete branch removed in js/core/roving-grid.js → red: “delete cross: Del on the card”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');
const open = `getComputedStyle(document.getElementById('confirm-modal')).display !== 'none'`;

test('delete key', { timeout: 280_000 }, async t => {
  const NAME = `r13_${process.pid}`,
    OTHERS = `r13x_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  buildAndRequire();
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  const others = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [OTHERS, `${OTHERS}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [others]).catch(() => {}));

  await t.test('delete cross: Del on the card', async () => {
    await geh('sammlung');
    await until(`!!document.querySelector('#gallery .sc')`, 'Collection');
    // Only once the collection has finished loading: a later rebuild would replace the
    // focused card, and Delete would go to the body of the page.
    await settle();
    // An own set (not shared with the sub-account): restorable, so Del deletes at once and offers undo.
    const row =
      await b.evaluate(`(() => { const t = document.querySelector('#gallery .sc[data-arg="75192-1"]'), k = t.querySelector('.tile-open'); k.focus();
      return { taste: k.getAttribute('aria-keyshortcuts'), cross: t.querySelector('.delbtn').tagName,
        focused: document.activeElement === k }; })()`);
    assert.deepEqual(row, { taste: 'Delete', cross: 'BUTTON', focused: true });
    for (const type of ['rawKeyDown', 'keyUp'])
      await b.tab('Input.dispatchKeyEvent', { type, key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
    await until(`!document.querySelector('#gallery .sc[data-arg="75192-1"]')`, 'deleted');
    assert.equal(await b.evaluate(open), false, 'Confirmation before something restorable');
    await b.evaluate(`[...document.querySelectorAll('#toasts .toast-action')].at(-1).click(); true`);
    await until(`!!document.querySelector('#gallery .sc[data-arg="75192-1"]')`, 'restored');
    await settle();
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
});
