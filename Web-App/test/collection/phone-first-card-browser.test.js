/**
 * On the phone the first card of the collection is in view, and a dismissed Rebrickable banner stays
 * away after reloading, in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  (measured) in mobile.css subtitle and breadcrumb of the collection's header shown again on the
 *      phone → red: “phone: first card” (49 % of the height)
 *   B  dismissRbHint() without localStorage → red: same place (banner after reloading)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

const CARD_TOP = `(() => { scrollTo(0, 0); const k = document.querySelector('#gallery .sc');
  return k ? k.getBoundingClientRect().top / innerHeight : 1; })()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function phoneFirstCard(_t, a) {
  const { b, until, settle } = a;
  /** @param {number} w @param {number} h @param {boolean} mobileView */
  const size = (w, h, mobileView) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: mobileView });
  try {
    await size(390, 844, true);
    await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
    await until(
      `!!document.querySelector('#gallery .sc') && !document.getElementById('rb-hint').hidden`,
      'Karten mit Band',
    );
    await settle();
    // The title line (52 of 844 px) stands visible above the switch since the collection names itself on
    // the phone too; the bounds carry it on top of what the cards may start at.
    const withBand = await b.evaluate(CARD_TOP);
    assert.ok(withBand < 0.44, `first card at ${Math.round(withBand * 100)} % of the height`);
    await b.evaluate(`document.querySelector('#rb-hint [data-click="dismissRbHint"]').click(); true`);
    await b.tab('Page.reload');
    await until(`!!document.querySelector('#gallery .sc')`, 'nach dem Neuladen', 200);
    await settle();
    assert.equal(await b.evaluate(`document.getElementById('rb-hint').hidden`), true, 'band back after reload');
    const without = await b.evaluate(CARD_TOP);
    assert.ok(without < 0.36, `without the band first card at ${Math.round(without * 100)} % of the height`);
  } finally {
    await size(1280, 900, false);
  }
}

test('phone: first card', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r19_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['phone: first card', phoneFirstCard]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
