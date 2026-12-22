/**
 * The groups of the user menu pass axe, in Chrome with a real server.
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  .umenu-group-title with color:#ddd → red: “menu” (axe color-contrast)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');
const { AXE } = require('../helpers/layout-measurement');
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

test('menu', { timeout: 300_000 }, async t => {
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

  await t.test('menu: groups without an axe finding', async () => {
    await b.evaluate(`document.getElementById('btn-umenu').click(); true`);
    await until(`document.getElementById('umenu-pop').hidden === false`, 'Menü offen');
    const findings = await b.evaluate(`(async () => {
      if (!window.axe) (0, eval)(${JSON.stringify(AXE)});
      const r = await axe.run(document.getElementById('umenu-pop'), { resultTypes: ['violations'] });
      return r.violations.map(v => v.id + ': ' + v.nodes.map(n => n.target.join(' ')).join(', ')); })()`);
    assert.deepEqual(findings, []);
    const title = await b.evaluate(
      `[...document.querySelectorAll('#umenu-pop .umenu-group-title')].filter(e => e.getClientRects().length).map(e => e.textContent.trim())`,
    );
    // Only the account group of the shared More list: everything else is on "Mehr" itself.
    const spec = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '..', '..', 'shared', 'more-menu.json'), 'utf8'),
    );
    assert.deepEqual(
      title,
      spec.groups
        .filter((/** @type {{ id: string }} */ g) => g.id === 'account')
        .map((/** @type {{ de: string }} */ g) => g.de),
    );
    await b.evaluate(`document.getElementById('btn-umenu').click(); true`);
  });
});
