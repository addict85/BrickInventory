/**
 * Offline the disabled floating button stays opaque and covers no content, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  the rule :root .btn.knopf-schwebend:disabled removed → red:
 *      “offline: button opaque” (opacity 0.5)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

test('offline button', { timeout: 280_000 }, async t => {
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

  await t.test('offline: button opaque', async () => {
    await geh('sammlung');
    await b.tab('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    try {
      await until(`document.querySelector('.button-floating')?.disabled === true`, 'Button disabled');
      const row = await b.evaluate(`(() => { const s = getComputedStyle(document.querySelector('.button-floating'));
        return { deckend: s.opacity, reason: s.backgroundColor }; })()`);
      assert.equal(row.deckend, '1', 'the disabled button is opaque');
      assert.doesNotMatch(row.reason, /rgba\(.*, 0(\.\d+)?\)$/, `with an opaque background: ${row.reason}`);
    } finally {
      await b.tab('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
      await b.evaluate(`dispatchEvent(new Event('online')); true`);
    }
    await until(`document.querySelector('.button-floating')?.disabled === false`, 'free again', 100);
  });
});
