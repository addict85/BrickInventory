/**
 * A search without a hit blames the search, an empty stock says that it is empty; on the real bundle in jsdom.
 *
 * Counter-checks (02.01.2027, each alone, bundle rebuilt):
 *   A  renderFinanceTables() drawing the tables in spite of "no hits" → red: “finances without a hit …”
 *   B  resultCount() without its first line → red: “the catalog without a hit …”
 *   C  catalogIsEmpty() always false → red: “the add dialog over an empty catalog …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

/** @param {Element | null | undefined} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
/** @param {any} w @param {any} field @param {string} value */
const type = (w, field, value) => {
  field.value = value;
  field.dispatchEvent(new w.Event('input', { bubbles: true }));
};

const NO_SETS = { success: true, total: 0, sets: /** @type {unknown[]} */ ([]) };
const ONE_SET = {
  set_number: '10294-1',
  name: 'Titanic',
  quantity: 1,
  purchase_price: 629,
  avg_price: 700,
  total_avg: '700',
  value_total: 700,
  acquisitions: [{ id: 1, condition: 'N', quantity: 1, purchase_price: 629, avg_price: 700, value_total: 700 }],
};

test('finances without a hit: no sums of something else, and the filter can be reset', async () => {
  const { w, d } = await openUi({
    '/v2/finance/valuation': {
      success: true,
      currency: 'EUR',
      totals: { min: '650', avg: '700', max: '760' },
      sets: [ONE_SET],
    },
  });
  try {
    await switchTab(w, 'finance');
    assert.ok(await waitFor(() => d.querySelector('#fin-tbl .dt tfoot')), 'the table is there');
    type(w, d.getElementById('fin-search'), 'zzz');
    assert.ok(await waitFor(() => d.querySelector('#fin-tbl .empty-state')), 'an empty state');
    assert.equal(text(d.querySelector('#fin-tbl h2')), 'Keine Treffer für «zzz»');
    assert.equal(d.querySelectorAll('#fin-tbl table').length, 0, 'the sums of all sets stand below "no hits"');
    d.querySelector('#fin-tbl [data-click="resetFilter"]').click();
    assert.ok(await waitFor(() => d.querySelector('#fin-tbl .dt tfoot')), 'the table is back');
    assert.equal(d.getElementById('fin-search').value, '');
  } finally {
    w.close();
  }
});

test('the catalog without a hit: the search found nothing, not "0 sets in the catalog"', async () => {
  const { w, d } = await openUi({ '/v2/catalog/sets': NO_SETS });
  try {
    await switchTab(w, 'catalog');
    assert.ok(await waitFor(() => text(d.getElementById('cat-count')) === '0 Sets im Katalog'), 'empty: that is true');
    type(w, d.getElementById('cat-search'), 'zzz');
    assert.ok(
      await waitFor(() => text(d.getElementById('cat-count')) === 'Keine Sets gefunden'),
      text(d.getElementById('cat-count')),
    );
  } finally {
    w.close();
  }
});

test('the add dialog over an empty catalog says that it is empty', async () => {
  const { w, d } = await openUi({ '/v2/catalog/sets': NO_SETS });
  try {
    d.querySelector('[data-click="openCapture"]').click();
    const field = () => d.getElementById('add-num');
    assert.ok(await waitFor(field), 'the dialog is there');
    field().focus();
    type(w, field(), 'Falcon');
    const line = () => text(d.querySelector('.suggest-none'));
    assert.ok(await waitFor(line), 'a line below the field');
    assert.equal(line(), 'Der Katalog ist noch leer. Gib die ganze Setnummer ein.');
  } finally {
    w.close();
  }
});
