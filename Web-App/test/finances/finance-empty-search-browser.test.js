/**
 * Finances without positions show no search field, in Chrome with a real server.
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  .fin-search-row removed from the rule for #tab-finance.finanzen-leer →
 *      red: “finances without positions”
 *   B  (21.12.2026) the overview stub without `pieces` → red: “finances without positions”
 *      (the patterned figures come along from the real overview)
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

test('finances without positions', { timeout: 300_000 }, async t => {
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

  await t.test('finances without positions: no search field', async () => {
    await b.evaluate(`document.querySelector('.ntab[data-tab="finance"]').click(); true`);
    await until(`document.getElementById('tab-finance').classList.contains('finances-empty')`, 'Finanzen leer');
    assert.equal(await b.evaluate(`document.getElementById('fin-search').getClientRects().length`), 0);
  });
});
