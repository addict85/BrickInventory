/**
 * On the phone the wishlist shows the list before the collapsed form, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (planned, verify in test phase):
 *   A  #mk-box open on the phone as well → red: “wishlist: list before the form”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

test('wishlist on the phone', { timeout: 280_000 }, async t => {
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

  // ── Phone ─────────────────────────────────────────────────────────────────
  await phone(true);

  await t.test('wishlist: list before the form', async () => {
    await geh('merkliste');
    await until(`!!document.querySelector('#mk-list .mk-row')`, 'Wishlist');
    const entry = await b.evaluate(`({ isOpen: document.getElementById('mk-box').open,
      upper: document.querySelector('#mk-list .mk-row').getBoundingClientRect().top, height: innerHeight })`);
    assert.equal(entry.isOpen, false, 'Form collapsed on the phone');
    assert.ok(entry.upper < entry.height * 0.6, `first watch item in the first view: ${JSON.stringify(entry)}`);
  });
});
