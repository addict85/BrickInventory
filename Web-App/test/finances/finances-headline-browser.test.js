/**
 * Finances show one market value: the headline card carries everything with a market price
 * ("zum mittleren BrickLink-Preis"), the P&L card and the chart header say which part is
 * comparable, and below the tables a single table compares only that part — no second "Total"
 * repeating the sets table's sum; its label counts the purchases without a price. On a phone a
 * price missing for lack of BrickLink access reads "kein Marktpreis", like the status symbol: nothing
 * was fetched, so nothing failed.
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  showValueCard() shows cards.market_value again → red: “one headline market value”
 *   B  showPnlCard() without the comparable count → red: “the P&L names the comparable part”
 *   C  totalsTable() for a single section with the grand total again → red: “no second total”
 *   D  (01.12.2026) setRow() back to noMarket(!hasPrice) → red: “the phone words missing access
 *      like the status symbol” (Abruf fehlgeschlagen)
 *   E  (01.12.2026) setsTable() with the bare finance.sum label → red: “no second total” (Summe)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { holdsSet } = require('../helpers/inventory');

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
      // 42115-1 has no price, and there is no BrickLink access here.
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
  /** @param {string} id */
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
    assert.equal(t2.foot, 'Summe (1 ohne Kaufpreis)');
    assert.equal(t2.rows.length, 1, `no second total: ${JSON.stringify(t2.rows)}`);
    assert.match(t2.rows[0], /Vergleichbar: 1 von 3 Positionen.*100\.00.*120\.00/);
  });

  await t.test('the phone words missing access like the status symbol', async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await settle(2000);
    const words = await b.evaluate(`[...document.querySelectorAll('[data-fin-kind="sets"] tbody tr .fin-no-market')]
      .filter(e => e.getClientRects().length).map(e => e.textContent.trim())`);
    assert.deepEqual(words.sort(), ['kein Marktpreis'], 'missing access is no failed fetch');
  });
});
