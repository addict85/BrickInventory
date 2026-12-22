/**
 * A placeholder does not look like a value: it is an example in italics, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the ::placeholder rule without font-style:italic in styles.css → red: “placeholder does not look
 *      like a value”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

test('placeholder', { timeout: 280_000 }, async t => {
  const NAME = `r12_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  /** @param {boolean} an */
  const phone = an =>
    b.tab(
      'Emulation.setDeviceMetricsOverride',
      an
        ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }
        : { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
    );

  await t.test('placeholder does not look like a value', async () => {
    // The alerts page comes with its part: its field exists once the page is open.
    await geh('alarme');
    await until(`!!document.getElementById('alert-new-set')`, 'alerts page');
    const row = await b.evaluate(`(() => { const f = document.getElementById('alert-new-set');
      return { text: f.placeholder, style: getComputedStyle(f, '::placeholder').fontStyle }; })()`);
    assert.deepEqual(row, { text: 'z. B. 75192-1', style: 'italic' });
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await phone(true);
});
