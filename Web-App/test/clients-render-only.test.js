/**
 * Neither UI recomputes money amounts.
 *
 * Counter-checks (measured 08.11.2026, again 28.11.2026): in finances.js loadFinance() hand showChart()
 * a market value summed from the rows (`allRows.reduce(… value_total …)`) → red: “the web app shows the
 * server's total value”. That the server delivers it is checked by gift-guv-db.test.js (“the total
 * value comes finished …”, C) and finance-overview-db.test.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { withoutComments } = require('./helpers/sources');
const { openUi, switchTab, waitFor } = require('./helpers/ui');
const { overview } = require('./helpers/overview');

/** Field names whose sum would be a business rule. */
const MONEY_FIELDS =
  'display_value|total_value|purchase_price|unit_price|current_price|avg_price|qty_avg_price|market_price|price';

/**
 * Places that MAY form a sum — with rationale.
 *
 * Keep it short: every line here is an exception to the rule and should
 * explain why the server cannot deliver it.
 */
const ALLOWED = [
  // Progress bars compute percent from done/total — not money.
];

test('the web app sums no money amounts itself', () => {
  const dir = path.join(ROOT, 'public', 'js');
  const hits = [];
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js') && x !== 'app.bundle.js')) {
    const src = withoutComments(fs.readFileSync(path.join(dir, f), 'utf8'));
    const re = new RegExp(String.raw`reduce\((?:\([^)]*\)|\w+)\s*=>[^;]{0,120}?\.(${MONEY_FIELDS})\b`, 'g');
    for (const m of src.matchAll(re)) {
      const row = src.slice(0, m.index).split('\n').length;
      const entryRow = `${f}:${row} summiert .${m[1]}`;
      if (!ALLOWED.includes(entryRow)) hits.push(entryRow);
    }
  }
  assert.deepEqual(
    hits,
    [],
    `The UI computes a money total itself:\n  ${hits.join('\n  ')}\nThe server delivers such totals ready-made (total_value, totals.grand_total). Two ways of computing mean two results as soon as the rule changes.`,
  );
});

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
