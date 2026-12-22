/**
 * Measures along common flows in real Chrome: set numbers of the list view stay on one line at 1440 px; at
 * 720 × 450 (200 % zoom) the value in the set detail is in view without scrolling; at 360 px the floating
 * button is at most 56 px wide after scrolling.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in mobile.css the rule `.header-remove .button-floating` removed → red: “measures” (button wider
 *      than 56 px)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {import('node:test').TestContext} _t @param {import('../helpers/app-browser').App} a */
async function measures(_t, a) {
  const { b, until, settle } = a;
  /** @param {number} w @param {number} h @param {boolean} mobileView */
  const size = (w, h, mobileView) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: mobileView });
  try {
    await size(1440, 900, false);
    await b.evaluate(
      `document.querySelector('.ntab[data-tab="gallery"]').click(); document.getElementById('vl').click(); true`,
    );
    await until(`!!document.querySelector('#gallery table tbody tr')`, 'Listenansicht');
    const numbers =
      await b.evaluate(`[...document.querySelectorAll('#gallery table tbody tr')].map(z => z.cells[1]).filter(Boolean)
      .map(c => { const lh = parseFloat(getComputedStyle(c).lineHeight) || 20; return [c.innerText.trim(), c.querySelector('*')?.getBoundingClientRect().height ?? c.getBoundingClientRect().height, lh]; })`);
    assert.ok(numbers.length >= 3, `only ${numbers.length} rows`);
    for (const [text, height, lh] of numbers)
      assert.ok(!text.includes('\n') && height <= 1.5 * lh + 24, `Number „${text}“ ${height}px`);

    await size(720, 450, false);
    await b.evaluate(
      `document.getElementById('vg').click(); document.querySelector('#gallery [data-click="openModal"]').click(); true`,
    );
    await until(
      `!!document.querySelector('#m-market-rows') && !document.querySelector('#m-market-rows .skeleton-row')`,
      'Set-Detail',
    );
    const upper = await b.evaluate(`document.getElementById('m-market-rows').getBoundingClientRect().top`);
    assert.ok(upper < 450 - 40, `Value box only at ${upper}px`);
    await b.evaluate(CLOSE);

    await size(360, 740, true);
    await b.evaluate(`window.scrollTo(0, 0); true`);
    await settle();
    for (const y of [120, 300, 600]) {
      await b.evaluate(`window.scrollTo(0, ${y}); true`);
      await settle();
    }
    const width = await b.evaluate(
      `document.querySelector('#tab-gallery .button-floating').getBoundingClientRect().width`,
    );
    assert.ok(width <= 56.5, `floating button ${width}px wide`);
  } finally {
    await size(1280, 900, false);
    await b.evaluate(`window.scrollTo(0, 0); true`);
  }
}

test('measures', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r17_${process.pid}`, holding: patternHousehold, allDesigns: true });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  // The PDF viewer uploads an instruction; otherwise it would stay for the next account with the same number.
  t.after(() =>
    require('node:fs').rmSync(require('node:path').join(__dirname, '..', '..', 'data', 'uploads', String(a.uid)), {
      recursive: true,
      force: true,
    }),
  );
  await a.settle();
  await a.b.evaluate(`document.querySelector('#setup-modal.open [data-click="setupLater"]')?.click(); true`);
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['measures', measures]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
