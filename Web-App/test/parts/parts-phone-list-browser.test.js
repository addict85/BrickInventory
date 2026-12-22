/**
 * On the phone the parts can be switched to a compact list, in real Chrome, in the household.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  #tab-parts .filter-bar > .vtgl hidden again → red: “… parts selectable as a compact list”
 *      (toggle missing); the list card without display:grid → red: same place („Listenzeile 131 px hoch“)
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

test('parts list on the phone', {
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

  await t.test('390 px: parts selectable as a compact list', async () => {
    await size(b, 390, 844, true);
    await closed('#/teile');
    await until(`!!document.querySelector('#parts-main .part-card')`, 'Teilekarten');
    const height = () =>
      b.evaluate(`Math.round(document.querySelector('#parts-main .part-card').getBoundingClientRect().height)`);
    const card = await height();
    const button = `document.querySelector('#tab-parts [data-click="chooseView"][data-arg2="table"]')`;
    assert.equal(await b.evaluate(`!!${button}?.checkVisibility()`), true, 'cards/list toggle is missing');
    await b.evaluate(`${button}.click(); true`);
    await settle();
    await until(`!!document.querySelector('#parts-main .part-card')`, 'Teile als Liste');
    const row = await height();
    const breit =
      await b.evaluate(`(() => { const r = document.querySelector('#parts-main .part-card').getBoundingClientRect();
      return { width: Math.round(r.width), page: document.documentElement.scrollWidth > innerWidth,
        pressed: ${button}.getAttribute('aria-pressed') }; })()`);
    assert.ok(card > 120, `card only ${card} px high`);
    assert.ok(row <= 72, `list row ${row} px high`);
    assert.ok(breit.width > 300, `row does not span the width: ${breit.width} px`);
    assert.equal(breit.page, false, 'page wider than the window');
    assert.equal(breit.pressed, 'true');
    await b.evaluate(`document.querySelector('#tab-parts [data-click="chooseView"][data-arg2="grid"]').click(); true`);
    await settle();
  });
});
