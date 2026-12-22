/**
 * An empty login puts the focus into the first field, in the real browser.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  in doLogin again ['lp','lu'] → red: “empty login: focus into the first field”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

test('empty login', { timeout: 280_000 }, async t => {
  const app = await startApp(t, { name: `r11_${process.pid}`, holding: patternCollection, allDesigns: true });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until } = app;

  await t.test('empty login: focus into the first field', async () => {
    await b.evaluate(`window.__alt = true; document.getElementById('btn-logout').click(); true`);
    await until(
      `!window.__alt && getComputedStyle(document.getElementById('login-screen')).display !== 'none'`,
      'Anmeldemaske',
    );
    await b.evaluate(`document.getElementById('btn-login').click(); true`);
    // Since round 26 (N4) the empty field reports itself without asking the server.
    await until(`document.getElementById('lu-error')?.hidden === false`, 'Fehler am Feld', 100);
    assert.equal(await b.evaluate(`document.activeElement?.id`), 'lu', 'empty login: focus in the first field');
  });
});
