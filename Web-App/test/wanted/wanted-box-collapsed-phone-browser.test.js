/**
 * On the phone a collapsed wishlist box is not taller than its title, in Chrome with a real server.
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  `.wanted-box:not([open]){padding-block:.5rem}` removed → red:
 *      “wishlist on the phone” (86 px with a 44 px title)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');
const { emptyOverview } = require('../helpers/overview');
const EMPTY = {
  success: true,
  currency: 'EUR',
  value_total: 0,
  sets: /** @type {unknown[]} */ ([]),
  parts: /** @type {unknown[]} */ ([]),
  figs: /** @type {unknown[]} */ ([]),
  total: 0,
};

test('wishlist on the phone', { timeout: 300_000 }, async t => {
  const a = await startApp(t, {
    name: `uxr_${process.pid}`,
    holding: patternCollection,
    intercept: [
      { pattern: '*finance/*valuation*', contains: '/finance/valuation', response: { ...EMPTY, totals: {} } },
      { pattern: '*finance/*valuation*', contains: '/finance/parts-valuation', response: EMPTY },
      { pattern: '*finance/*valuation*', contains: '/finance/minifigs-valuation', response: EMPTY },
      // The overview brings the valued parts and figures along (pieces=1); empty like the valuations.
      {
        pattern: '*finance/overview*',
        contains: '/finance/overview',
        response: { ...emptyOverview(), pieces: { parts: [], figs: [] } },
      },
    ],
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  t.after(() =>
    fs.rmSync(path.join(__dirname, '..', '..', 'data', 'uploads', String(a.uid)), { recursive: true, force: true }),
  );
  await settle();
  await b.evaluate(`document.querySelector('#setup-modal.open [data-click="setupLater"]')?.click(); true`);

  await t.test('wishlist on the phone: collapsed not taller than the title', async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await b.evaluate(`document.querySelector('.ntab[data-tab="wanted"]').click(); true`);
    // The wishlist page comes with its part.
    await until(
      `document.getElementById('tab-wanted').classList.contains('active') && !!document.getElementById('mk-box')`,
      'Merkliste',
    );
    await b.evaluate(`document.getElementById('mk-box').open = false; true`);
    const m = await b.evaluate(`(() => { const k = document.getElementById('mk-box'), s = k.querySelector('summary');
      return { box: k.getBoundingClientRect().height, title: s.getBoundingClientRect().height }; })()`);
    assert.ok(m.box <= m.title + 20, `collapsed ${m.box} px with ${m.title} px title`);
    await b.tab('Emulation.clearDeviceMetricsOverride');
  });
});
