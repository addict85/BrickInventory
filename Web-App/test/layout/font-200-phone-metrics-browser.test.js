/**
 * At 200 % font on the phone the metrics wrap without a line starting with „·“ and the bar hides its
 * names, in real Chrome, in the household (patternHousehold, sub-account with a long name).
 *
 * Counter-checks (measured 13.11.2026, each alone, bundle rebuilt):
 *   A  `.brick-stats` in mobile.css without overflow-x: clip → red: “200 % Schrift am Telefon” (line starts
 *      with “·”)
 *   B  (08.12.) in @container bar the rule hiding the names removed → red: “200 % Schrift am Telefon”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {number} width
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height = 900) {
  const mobileView = width <= 640;
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: mobileView,
  });
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function schrift200Phone(_t, a) {
  const { b, until, settle } = a;
  await size(b, 390, 844);
  await b.evaluate(`document.documentElement.style.setProperty('font-size', '200%', 'important'); true`);
  try {
    await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); scrollTo(0, 0); true`);
    await until(`!!document.querySelector('#gallery .sc')`, 'Collection');
    await settle();
    const entry = await b.evaluate(`(() => {
      const k = [...document.querySelectorAll('#tab-gallery .brick-stats .bstat')].filter(e => e.checkVisibility());
      const tops = k.map(e => Math.round(e.getBoundingClientRect().top));
      // Every figure carries its dot in front; at the start of a line it must lie outside the strip, which
      // cuts it off, at the end of a line none can stand.
      const strip = document.querySelector('#tab-gallery .brick-stats');
      const cut = getComputedStyle(strip).overflowX === 'clip' ? strip.getBoundingClientRect().left : 0;
      const orphaned = k.filter((e, i) => i === 0 || tops[i] > tops[i - 1] + 2)
        .map(e => { const dot = getComputedStyle(e, '::after');
          return Math.round(e.getBoundingClientRect().left + parseFloat(dot.left) + parseFloat(dot.width) - cut); })
        .filter(d => !(d <= 0));
      const nav = document.querySelector('nav:not(.settings-nav)');
      const names = [...nav.querySelectorAll('.ntab')].filter(t => t.checkVisibility())
        .filter(t => { const l = t.querySelector('.tab-label');
          return l.getBoundingClientRect().width <= 1 ? !t.getAttribute('aria-label') : l.scrollWidth > l.clientWidth + 1; })
        .map(t => t.querySelector('.tab-label').textContent.trim());
      return { rows: new Set(tops).size, orphaned, bar: Math.round(nav.getBoundingClientRect().height), names,
        targets: [...nav.querySelectorAll('.ntab')].filter(t => t.checkVisibility()).map(t => Math.round(t.getBoundingClientRect().height)) }; })()`);
    assert.ok(entry.rows > 1, `Test setup: the key figures do not wrap (${entry.rows} row)`);
    assert.deepEqual(entry.orphaned, [], 'Row starts with „·“');
    assert.ok(entry.bar <= 100, `Bar ${entry.bar} px high`);
    assert.deepEqual(entry.names, [], 'Label of the bar cut off');
    assert.ok(Math.min(...entry.targets) >= 44, `Tippziel ${Math.min(...entry.targets)} px`);
  } finally {
    await b.evaluate(`document.documentElement.style.removeProperty('font-size'); true`);
    await size(b, 1280);
  }
}

test('200 % font on the phone', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r20_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['200 % Schrift am Telefon', schrift200Phone]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
