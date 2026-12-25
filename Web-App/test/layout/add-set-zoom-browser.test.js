/**
 * At 200 % zoom the button „Set hinzufügen“ covers no card, in real Chrome, in the household.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  the rule for max-height 500px ineffective (50px) → red: “200 % zoom …” (button over a card)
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

test('add set at 200 % zoom', {
  concurrency: 1,
  timeout: 420_000,
}, async t => {
  const app = await startApp(t, { name: `r28_${process.pid}`, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  /** @param {string} hash */
  const closed = async hash => {
    await b.evaluate(`location.hash = ${JSON.stringify(hash)}; scrollTo(0, 0); true`);
    await settle();
  };

  await t.test('200 % zoom (640 × 450): "add set" covers no card', async () => {
    await size(b, 640, 450, false);
    await closed('#/sammlung');
    await until(`document.querySelectorAll('#gallery .sc').length >= 3`, 'drei Karten');
    for (const y of [0, 200, 350, 500]) {
      await b.evaluate(`scrollTo(0, ${y}); true`);
      await settle(300);
      const m = await b.evaluate(`(() => {
        const k = document.querySelector('#tab-gallery .button-floating').getBoundingClientRect();
        const over = [...document.querySelectorAll('#gallery .sc')].map(e => e.getBoundingClientRect())
          .filter(r => r.left < k.right && r.right > k.left && r.top < k.bottom && r.bottom > k.top).length;
        return { over, upper: Math.round(k.top), lower: Math.round(k.bottom) };
      })()`);
      assert.equal(m.over, 0, `scrolled to ${y} px the button covers a card (${m.upper}–${m.lower})`);
    }
    await b.evaluate(`scrollTo(0, 0); true`);
    assert.equal(
      await b.evaluate(`document.querySelector('#tab-gallery .button-floating').checkVisibility()`),
      true,
      'button not visible at the top',
    );
  });
});
