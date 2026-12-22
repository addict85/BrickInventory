/**
 * All buttons of a voucher row share one font size, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (planned, verify in test phase):
 *   A  .v-btn with its own font-size in styles.css → red: “voucher: one button size”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;

test('voucher buttons', { timeout: 280_000 }, async t => {
  const NAME = `r12_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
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

  await t.test('voucher: one button size', async () => {
    await b.evaluate(klick('.more-item[data-more-id="vouchers"]'));
    await until(`!!document.querySelector('.voucher-row')`, 'Vouchers');
    const sizes = await b.evaluate(
      `[...document.querySelectorAll('.voucher-row :is(.v-btn, .btn)')].filter(k => k.checkVisibility()).map(k => getComputedStyle(k).fontSize)`,
    );
    assert.ok(sizes.length >= 4, `only ${sizes.length} buttons`);
    assert.equal(new Set(sizes).size, 1, `Font sizes ${sizes}`);
  });
});
