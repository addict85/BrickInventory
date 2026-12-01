/**
 * Finances: the cards cost, market value and gain/loss never contradict
 * each other. The server computes them over the same items (with purchase and
 * market price, gifts with 0), the UI shows exactly these numbers and
 * names what is not computed. Checked: the real server computation (baseTheMetrics), and that the
 * real bundle in jsdom shows the overview's numbers as they come.
 *
 * Counter-checks (measured on 03.11.2026, the UI ones again on 28.11.2026):
 *   A  in showPnlCard() the amount again as total_market_value − total_paid → red:
 *      “the page shows the server's numbers unchanged” (−58.54 instead of 333.92)
 *   B  in comparableSums() again only purchase price > 0 (gift out) → red:
 *      “server: a gift counts …”
 *   C  in baseTheMetrics() withoutPurchase not counted → red: “server: gift
 *      counts along …” (counter [11, 5, 6, 0])
 *   D  chart header back to cards.total_market_value → red: “chart header = comparable market value”
 *   G  totalsTable() always with the grand total row → red: “grand total with a single section”
 *   F  showValueCard() back to cards.market_value → red: “headline = everything with a market
 *      price” (1863.90 instead of 1910.40)
 *   E  renderFinanceTables() gives totalsTable() the sum of the set rows' value_total → red: the
 *      totals row shows 1.908,90 instead of 1.910,40
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const _req = require('./helpers/sources').buildAndRequire();
const { baseTheMetrics, totalPnlPercent } = _req('src/finances/calculation/profitLoss.js');
const { openUi, switchTab, waitFor } = require('./helpers/ui');
const { overview } = require('./helpers/overview');

const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
/** Without thousands separators: “1.929,94 €” → “1929,94 €”. */
const plain = s => s.replace(/[’'.\u202f\u00a0](?=\d{3}(?!\d))/g, '');
/** Number from formatted text, whatever separators the language sets: “1’863.90”, “1.863,90 €”, “−21,8 %”. */
const amount = s => {
  const m = String(s).match(/([−+-]?)\s*(\d[\d’'.,\u202f\u00a0]*)/);
  if (!m) return NaN;
  const raw = m[2].replace(/[’'\u202f\u00a0]/g, '').replace(/[.,]$/, '');
  const dec = raw.match(/[.,](\d{1,2})$/);
  const whole = (dec ? raw.slice(0, -dec[0].length) : raw).replace(/[.,]/g, '');
  const v = Number(whole + (dec ? '.' + dec[1] : ''));
  return m[1] === '−' || m[1] === '-' ? -v : v;
};

// As in the account “anna”: three sets with both prices, one gift, four sets
// without market price, one set without purchase price, a part and a minifigure without market price.
const SETS = [
  ['10294-1', 679.99, 712.4],
  ['75192-1', 650, 801.5],
  ['10300-1', 0, 163.8],
  ['21318-1', 199.99, 186.2],
  ['42115-1', 99.99, 0],
  ['60337-1', 99.99, 0],
  ['10497-1', 99.99, 0],
  ['71043-1', 99.99, 0],
  ['40000-1', null, 45],
];
const lines = [
  ...SETS.map(([, k, m]) => ({ purchase_price: k, current_price: m, quantity: 1 })),
  { purchase_price: 0.12, current_price: 0, quantity: 250 },
  { purchase_price: 4.5, current_price: 0, quantity: 2 },
];

test('server: a gift counts, without market or purchase price not', () => {
  const b = baseTheMetrics(lines);
  assert.equal(b.baseline_market_value, '1863.90');
  assert.equal(b.baseline_cost, '1529.98');
  assert.equal(b.baseline_pnl_amount, '333.92');
  assert.deepEqual(
    [b.positions, b.positions_valued, b.positions_without_market_price, b.positions_without_purchase_price],
    [11, 4, 6, 1],
  );
  assert.equal(b.cost_without_market_price, '438.96');
  assert.equal(b.market_value_without_purchase_price, '45.00');
  assert.equal(totalPnlPercent(lines), '21.8');
});

test("UI: the page shows the server's numbers unchanged", async () => {
  // The cards' basis from the server computation above; the rows would sum to other numbers (a set
  // without a market price, a part bought at 0.12): the page must show what the snapshot says.
  const b = baseTheMetrics(lines);
  const o = overview({
    cards: {
      cost_basis: Number(b.baseline_cost),
      market_value: Number(b.baseline_market_value),
      pnl_amount: Number(b.baseline_pnl_amount),
      pnl_percent: Number(totalPnlPercent(lines)),
      total_paid: 1968.94,
      total_market_value: 1910.4,
      cost_partial: true,
      value_partial: true,
    },
    // 1.50 more than the rows below: the page must not add them up itself.
    sections: {
      sets: { purchase: 1929.94, value: 1910.4 },
      parts: { purchase: 30, value: 0 },
      figs: { purchase: 9, value: 0 },
    },
  });
  const sets = SETS.map(([nr, k, m]) => ({
    set_number: nr,
    name: nr,
    quantity: 1,
    purchase_price: k,
    avg_price: m,
    value_total: m,
    acquisitions: [],
    ...(m ? {} : { error: 'kein Preis' }),
  }));
  const { w, d } = await openUi({
    '/v2/finance/valuation': { success: true, currency: 'EUR', sets },
    '/v2/finance/overview': o,
  });
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#fin-tbl tfoot') && d.getElementById('fin-sum').dataset.loaded);
    const shown = id => amount(text(d.getElementById(id)));
    assert.equal(shown('fin-cost-basis'), 1529.98);
    assert.equal(shown('fin-value'), 1910.4, 'headline = everything with a market price');
    assert.equal(shown('fin-pnl-sub'), 333.92);
    assert.equal(shown('fin-total-pnl'), 21.8);
    assert.equal(shown('fin-paid'), 1968.94);
    assert.match(text(d.getElementById('fin-value-sub')), /6 Positionen ohne Marktpreis nicht enthalten/);
    assert.equal(text(d.getElementById('fin-cost-basis-title')), 'Bezahlt für bewertete Teile');
    const basis = text(d.getElementById('fin-basis'));
    assert.ok(!d.getElementById('fin-basis').hidden, 'Base row is missing');
    assert.match(basis, /4 von 11 Positionen/);
    assert.match(basis, /6 Positionen ohne Marktpreis nicht gerechnet \(Kaufpreis [^)]*438[.,]96/);
    assert.match(basis, /1 Position ohne Kaufpreis nicht gerechnet/, 'Row names the position without a purchase price');
    assert.match(basis, /2 geschätzte Kaufpreise/);
    const range = [...d.querySelectorAll('#fin-range .fin-range-val')].map(e => amount(text(e)));
    assert.deepEqual(range, [1611.25, 1863.9, 2240.4], 'price range of the snapshot');
    // The section sum and the comparable pair under the tables, also from the snapshot.
    assert.match(plain(text(d.querySelector('[data-fin-kind="sets"] tfoot'))), /1929,94.*1910,40/);
    // One section only: no grand total repeating its sum, but the comparable pair.
    const sum = plain(text(d.querySelector('.dt-sum tbody')));
    assert.match(sum, /Vergleichbar: 4 von 11 Positionen.*1529,98.*1863,90/);
    assert.equal(d.querySelector('.dt-sum tfoot'), null, 'grand total with a single section');
    await waitFor(() => text(d.getElementById('portfolio-current')) !== '—');
    assert.equal(amount(text(d.getElementById('portfolio-current'))), 1863.9, 'chart header = comparable market value');
  } finally {
    w.close();
  }
});
