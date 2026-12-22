/**
 * The login page in real Chrome, in the household, signed out: both field messages leave the same gap below them on the phone, and
 * the start box keeps a dark background in dark mode.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  .sform .fg > .field-error{contain:none} removed → red: “… the same gap below both field messages”
 *      (27.5 px against 8 px)
 *   B  the dark rule for #start-offline removed → red: “start box …” (background rgb(255, 255, 255))
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {number} width @param {number} height @param {boolean} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

test('login page', {
  concurrency: 1,
  timeout: 420_000,
}, async t => {
  const app = await startApp(t, { name: `r28_${process.pid}`, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, port } = app;

  // Logged out from here on.
  await t.test('390 px: the same gap below both field messages of the login', async () => {
    await size(b, 390, 844, true);
    await b.tab('Network.clearBrowserCookies');
    // The old page also has a login button: first wait until it is gone.
    await b.evaluate(`window.__alteSeite = true`);
    await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await until(
      `!window.__alteSeite && document.getElementById('login-screen')?.hidden === false && typeof document.getElementById('btn-login')?.onclick === 'function'`,
      'Anmeldemaske',
    );
    await b.evaluate(`document.getElementById('lu').value = ''; document.getElementById('lp').value = '';
      document.getElementById('btn-login').click(); true`);
    await until(`!!document.getElementById('lp-error')?.textContent`, 'Feldmeldungen');
    const m = await b.evaluate(`(() => {
      const r = id => document.getElementById(id).getBoundingClientRect();
      const naechstes = id => document.getElementById(id).closest('.fg').nextElementSibling;
      const folgt = e => { while (e && !e.checkVisibility()) e = e.nextElementSibling; return e?.getBoundingClientRect() ?? { top: NaN }; };
      return { lu: folgt(naechstes('lu-error')).top - r('lu-error').bottom, lp: folgt(naechstes('lp-error')).top - r('lp-error').bottom };
    })()`);
    assert.ok(Math.abs(m.lu - m.lp) <= 1, `gap below the messages ${m.lu} px versus ${m.lp} px`);
  });

  for (const dark of [false, true])
    await t.test(`start box ${dark ? 'dark' : 'light'}`, async () => {
      await b.tab('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }],
      });
      await b.tab('Page.reload');
      await until(`typeof document.getElementById('btn-login')?.onclick === 'function'`, 'Anmeldemaske');
      const m = await b.evaluate(`(() => { const k = document.getElementById('start-offline'); k.hidden = false;
        const s = getComputedStyle(k); const r = { reason: s.backgroundColor, font: s.color,
        dark: document.documentElement.hasAttribute('data-dark') }; k.hidden = true; return r; })()`);
      assert.equal(m.dark, dark, 'data-dark follows the system');
      /** @param {string} c */
      const hell = c =>
        /** @type {RegExpMatchArray} */ (c.match(/\d+/g)).slice(0, 3).reduce((a, x) => a + Number(x), 0) / 3;
      if (dark) {
        assert.ok(hell(m.reason) < 60, `box light in dark mode: ${m.reason}`);
        assert.ok(hell(m.font) > 180, `text dark on dark: ${m.font}`);
      } else assert.equal(m.reason, 'rgb(255, 255, 255)');
    });
});
