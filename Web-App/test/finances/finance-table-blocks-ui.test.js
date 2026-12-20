/**
 * The finance table draws in blocks of 100, appends the next block below the drawn rows instead of
 * redrawing the table, offers „Alle anzeigen (n)“ for search in the page and draws everything for print.
 * Real bundle in jsdom; the observer never reports, so only the button and print load more.
 *
 * Counter-checks (intended, each alone):
 *   A  finMore() back to renderFinanceTables() → red: “the next rows are appended” (the first row is a
 *      new node)
 *   B  the button left out of moreRows() → red: “a button shows all 250”
 *   C  the beforeprint listener removed → red: “print draws every row”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');
const { overview } = require('../helpers/overview');

const SETS = Array.from({ length: 250 }, (_, i) => ({
  set_number: `${20000 + i}-1`,
  name: `Probe ${i}`,
  quantity: 1,
  purchase_price: 10,
  avg_price: 12,
  value_total: 12,
  from_cache: true,
  is_fallback: false,
  no_price: false,
  mixed: false,
  acquisitions: /** @type {unknown[]} */ ([]),
}));

/** The finances with 250 sets and an observer that never reports. */
async function finances() {
  const o = await openUi(
    {
      '/v2/finance/valuation': {
        success: true,
        currency: 'EUR',
        condition: 'N',
        value_total: 3000,
        foreign_currency_purchases: 0,
        totals: { min: '0', avg: '3000', max: '0', qty_avg: '3000' },
        sets: SETS,
      },
      '/v2/finance/overview': overview(),
    },
    {
      before: w => {
        w.IntersectionObserver = class {
          observe() {}
          disconnect() {}
        };
      },
    },
  );
  await switchTab(o.w, 'finance');
  assert.ok(await waitFor(() => rows(o.d).length > 0), 'no table');
  return o;
}
const rows = (/** @type {import('../helpers/ui').UiDocument} */ d) =>
  d.querySelectorAll('#fin-tbl [data-fin-kind="sets"] tbody tr');

test('a button shows all 250, the next rows are appended', async () => {
  const o = await finances();
  try {
    assert.equal(rows(o.d).length, 100, 'the first block');
    const first = rows(o.d)[0];
    const all = o.d.querySelector('#fin-more-rows [data-click="finShowAll"]');
    assert.ok(all, 'a button shows all 250');
    assert.match(all.textContent, /Alle anzeigen \(250\)/);
    all.click();
    assert.equal(rows(o.d).length, 250, 'a button shows all 250');
    assert.equal(rows(o.d)[0], first, 'the next rows are appended');
    assert.equal(o.d.getElementById('fin-more-rows'), null, 'nothing left to load');
  } finally {
    o.w.close();
  }
});

test('print draws every row', async () => {
  const o = await finances();
  try {
    assert.equal(rows(o.d).length, 100);
    o.w.dispatchEvent(new o.w.Event('beforeprint'));
    assert.equal(rows(o.d).length, 250, 'print draws every row');
  } finally {
    o.w.close();
  }
});
