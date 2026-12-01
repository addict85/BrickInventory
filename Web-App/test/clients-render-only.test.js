/**
 * Neither UI recomputes money amounts.
 *
 * Counter-checks (measured 08.11.2026, again 28.11.2026): in finances.js loadFinance() hand showChart()
 * a market value summed from the rows (`allRows.reduce(… value_total …)`) → red: “the web app shows the
 * server's total value”. That the server delivers it is checked by gift-pnl-db.test.js (“the total
 * value comes finished …”, C) and finance-overview-db.test.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { openUi, switchTab, waitFor } = require('./helpers/ui');
const { overview } = require('./helpers/overview');

test("the web app shows the server's total value", async () => {
  // The header number and the market value card carry the snapshot's market value; the server says 777,
  // the tables' own sum would be 0.
  const { w, d } = await openUi({
    '/v2/finance/overview': overview({
      cards: {
        cost_basis: null,
        market_value: 777,
        pnl_amount: null,
        pnl_percent: null,
        total_paid: 0,
        total_market_value: 777,
        cost_partial: false,
        value_partial: false,
      },
    }),
  });
  try {
    await switchTab(w, 'finance');
    assert.ok(
      await waitFor(() => /777/.test(d.getElementById('portfolio-current')?.textContent || '')),
      `Kopfzahl: ${d.getElementById('portfolio-current')?.textContent}`,
    );
    assert.match(d.getElementById('fin-value').textContent, /777/);
  } finally {
    w.close();
  }
});
