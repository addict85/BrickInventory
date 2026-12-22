/**
 * The finances in the real browser, in a household (sub-account with the same set): one purchase per row with its account, sums without double counting, and at 200 %
 * the axis is short and the header gives way.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  valueSets collects the purchases only by set number again →
 *      red: “finances: one purchase per row, with account” (4 rows Tree House)
 *   B  setsWithEntries without GROUP BY → red: “finances: sums without
 *      double counting” (purchase prices 2149.97 instead of 1739.98)
 *   C  axesAmount without the short form → red: “200 %: axis short, header gives way”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('finances in the household', { timeout: 280_000 }, async t => {
  const NAME = `r12_${process.pid}`,
    KIND = `${NAME}_kind`;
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

  await t.test('finances: one purchase per row, with account', async () => {
    await geh('finanzen');
    await until(`!!document.querySelector('#fin-tbl [data-fin-kind="sets"] tfoot')`, 'Finances loaded', 200);
    const lines = await b.evaluate(`[...document.querySelectorAll('#fin-tbl [data-fin-kind="sets"] tbody tr')]
      .filter(r => r.textContent.includes('Tree House')).map(r => [...r.querySelectorAll('.owner-badge')].map(x => x.textContent.replace('Konto: ', '')))`);
    assert.deepEqual(
      lines.map((/** @type {string[]} */ row) => row.join()).sort(),
      [KIND, `${NAME} (ich)`].sort(),
      'one row per purchase with its account',
    );
    assert.match(
      await b.evaluate(text('#fin-tbl .fin-legend')),
      /Kaufpreis dieser Zeile/,
      'the legend explains the percentages',
    );
  });

  await t.test('finances: sums without double counting', async () => {
    const row =
      await b.evaluate(`Promise.all([fetch('/api/v2/finance/pnl').then(r => r.json()), fetch('/api/v2/finance/valuation').then(r => r.json())])
      .then(([p, v]) => ({ purchase: p.totals.sets_purchase, market: v.totals.avg, tree: p.sets.filter(s => s.set_number === '21318-1').map(s => s.quantity) }))`);
    // 679.99 + 650 + 0 (gift) + 199.99 + 210; market value 712.40 + 801.50 + 163.80 + 2 × 186.20.
    assert.deepEqual(row, { purchase: '1739.98', market: '2050.10', tree: [2] });
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await phone(true);

  await t.test('200 %: axis short, header gives way', async () => {
    await b.evaluate(
      `document.documentElement.style.fontSize = '200%'; document.getElementById('portfolio-chart').innerHTML = ''; true`,
    );
    try {
      await geh('sammlung');
      await geh('finanzen');
      await until(`!!document.querySelector('#portfolio-chart svg polyline')`, 'Wertdiagramm', 200);
      assert.ok(
        await b.evaluate(
          `[...document.querySelectorAll('#portfolio-chart svg text')].some(x => /Tsd\\./.test(x.textContent))`,
        ),
        'Thousands short',
      );
      await b.evaluate(`scrollTo(0, 0); true`);
      await sleep(200);
      await b.evaluate(`scrollTo(0, 600); true`);
      await sleep(400);
      const row = await b.evaluate(
        `({ head: getComputedStyle(document.querySelector('header')).transform, bar: getComputedStyle(document.querySelector('nav:not(.settings-nav)')).transform })`,
      );
      assert.notEqual(row.head, 'none', 'the header moves away when scrolling');
      assert.notEqual(row.bar, 'none', 'the bar moves away when scrolling');
    } finally {
      await b.evaluate(`document.documentElement.style.fontSize = ''; scrollTo(0, 0); true`);
    }
  });
});
