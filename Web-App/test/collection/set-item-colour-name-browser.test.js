/**
 * The item detail of a set names the colour in German, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  openSetItemDetail again without colorName → red: “color name in German”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('colour name', { timeout: 280_000 }, async t => {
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

  await t.test('color name in German', async () => {
    await geh('teile');
    await until(
      `!!document.querySelector('.part-card[data-click="openSetItemDetail"][data-arg3="0"]')`,
      'Parts from sets',
    );
    await b.evaluate(klick('.part-card[data-click="openSetItemDetail"][data-arg3="0"]'));
    await until(
      `document.getElementById('setitem-modal').classList.contains('open') && /·/.test(document.getElementById('setitem-sub').textContent)`,
      'Teil-Dialog',
    );
    assert.match(await b.evaluate(text('#setitem-sub')), /· Schwarz$/);
    await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await phone(true);
});
