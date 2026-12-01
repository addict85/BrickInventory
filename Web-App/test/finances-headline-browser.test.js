/**
 * Finances show one market value: the headline card carries everything with a market price
 * ("zum mittleren BrickLink-Preis"), the P&L card and the chart header say which part is
 * comparable, and below the tables a single table compares only that part — no second "Total"
 * repeating the sets table's sum. On a phone a missing price reads like the desktop legend.
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  showValueCard() shows cards.market_value again → red: “one headline market value”
 *   B  showPnlCard() without the comparable count → red: “the P&L names the comparable part”
 *   C  totalsTable() for a single section with the grand total again → red: “no second total”
 *   D  noMarket() always 'finance.no_market_price' → red: “the phone words a failed fetch
 *      like the legend”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers/app-browser');
const { holdsSet } = require('./helpers/inventory');

test('finances: one headline value, like-for-like totals', { timeout: 240_000 }, async t => {
  const app = await startApp(t, {
    name: `finhead_${process.pid}`,
    currency: null,
    holding: async (db, uid) => {
      await holdsSet(db, uid, '10294-1', 1, { price: 100 });
      await holdsSet(db, uid, '42115-1', 1, { price: 50 });
      await holdsSet(db, uid, '75192-1', 1);
      for (const [nr, p] of [
        ['10294-1', 120],
        ['75192-1', 300],
      ])
        await db.run(
          `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
           VALUES ($1, 'N', 'CHF', $2, $2, $2, $2, 10, NOW()) ON CONFLICT DO NOTHING`,
          [nr, p],
        );
      // 42115-1 has no price and no BrickLink access here: its fetch fails.
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();
  await b.evaluate(`location.hash = '#/finanzen'; true`);
  await until(`document.querySelectorAll('[data-fin-kind="sets"] tbody tr').length === 3`, 'three sets', 200);
  await until(`document.getElementById('fin-sum').dataset.loaded === '1'`, 'cards loaded');
  const text = id =>
    b.evaluate(`document.getElementById(${JSON.stringify(id)}).textContent.replace(/\\s+/g, ' ').trim()`);

  await t.test('one headline market value', async () => {
    assert.equal(await text('fin-value-title'), 'Marktwert');
    assert.match(await text('fin-value'), /420\.00/, 'one headline market value');
    assert.match(await text('fin-value-sub'), /mittleren BrickLink-Preis.*1 Position ohne Marktpreis/);
  });

  await t.test('the P&L names the comparable part', async () => {
    assert.match(await text('fin-total-pnl'), /20/);
    assert.match(await text('fin-pnl-sub'), /Vergleichbar: 1 von 3 Positionen/, 'the P&L names the comparable part');
    assert.match(await text('portfolio-current-label'), /Vergleichbar: 1 von 3/);
  });

  await t.test('no second total', async () => {
    const t2 = await b.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#fin-tbl .dt-sum tbody tr')].map(r => r.textContent.replace(/\\s+/g, ' ').trim());
      return { rows, foot: document.querySelector('[data-fin-kind="sets"] tfoot td').textContent.trim() };
    })()`);
    assert.equal(t2.foot, 'Summe');
    assert.equal(t2.rows.length, 1, `no second total: ${JSON.stringify(t2.rows)}`);
    assert.match(t2.rows[0], /Vergleichbar: 1 von 3 Positionen.*100\.00.*120\.00/);
  });

  await t.test('the phone words a failed fetch like the legend', async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await settle(2000);
    const words = await b.evaluate(`[...document.querySelectorAll('[data-fin-kind="sets"] tbody tr .fin-no-market')]
      .filter(e => e.getClientRects().length).map(e => e.textContent.trim())`);
    assert.deepEqual(words.sort(), ['Abruf fehlgeschlagen'], 'the phone words a failed fetch like the legend');
  });
});
