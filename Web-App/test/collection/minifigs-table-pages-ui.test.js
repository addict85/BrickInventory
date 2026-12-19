/**
 * The minifigures tab (views/minifigs/minifigs.js) in jsdom: the table view with gaps in the rows, a
 * second page appended to the table, a search without hits, the valuation and a list that cannot be
 * read.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  in renderFigs() `f.fig_name || '—'` → `f.fig_name` → red: “the table shows every figure …”
 *
 * Counter-checks (19.12.2026, intended):
 *   C  appendFigs() rebuilds the whole list instead of appending rows → red: same test (row object replaced)
 *   D  reconcileMinifigsEmpty() without the no-hits state → red: “a search without hits …”
 *   E  loadMinifigs() writes the value also at 0 → red: “a search without hits says so …” (“0” instead of “—”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

const fig = (/** @type {string} */ n, /** @type {object} */ o = {}) => ({
  id: /** @type {null} */ (null),
  in_sets: '10294-1',
  set_number: '10294-1',
  storage: /** @type {null} */ (null),
  unit_price: /** @type {null} */ (null),
  fig_number: n,
  condition: 'N',
  conditions: ['N'],
  fig_name: `Figure ${n}`,
  quantity: 1,
  total_quantity: 2,
  image_url: `https://cdn.rebrickable.com/media/sets/${n}.jpg`,
  set_added_at: '2026-11-01T10:00:00Z',
  source: 'set',
  ...o,
});
const PAGE1 = [
  fig('fig-000001'),
  fig('fig-000002', { fig_name: null, image_url: null, set_added_at: null, total_quantity: null, quantity: 3 }),
];
const PAGE2 = [fig('fig-000003')];

/** @param {Record<string, unknown>} answers */
async function figs(answers) {
  const o = await openUi(answers);
  try {
    o.w.localStorage.setItem('bim_view_figs-view', 'table');
  } catch (_) {
    /* without storage */
  }
  await switchTab(o.w, 'minifigs');
  return o;
}

test('the table shows every figure with stand-ins; a second page is appended', async () => {
  const o = await figs({
    '/v2/minifigs': (/** @type {string} */ u) =>
      /page=2/.test(u)
        ? { success: true, figs: PAGE2, total: 3 }
        : /page=3/.test(u)
          ? { success: true, figs: [], total: 3 }
          : { success: true, figs: PAGE1, total: 3 },
    '/v2/finance/minifigs-valuation': {
      success: true,
      currency: 'EUR',
      figs: [],
      value_total: 123.5,
      total: 0,
      page: 1,
      page_size: 0,
    },
  });
  try {
    o.d.querySelector('[data-click="chooseView"][data-arg="figs-view"][data-arg2="table"]').click();
    assert.ok(await waitFor(() => o.d.querySelector('#figs-list .dt tbody tr')), 'table drawn');
    const first = o.d.querySelector('#figs-list .dt tbody tr');
    assert.ok(
      await waitFor(() => o.d.querySelectorAll('#figs-list .dt tbody tr').length === 3, 4000),
      'page 2 appended',
    );
    assert.equal(o.d.querySelector('#figs-list .dt tbody tr'), first, 'the first rows stay as they were');
    const second = [...o.d.querySelectorAll('#figs-list .dt tbody tr')][1];
    const cells = [...second.cells].map(c => c.textContent.trim());
    assert.deepEqual(cells.slice(2), ['—', '3', '—']);
    assert.ok(second.querySelector('.image-ph'), 'a placeholder instead of an image');
    assert.match(o.d.getElementById('mf-val').textContent, /123/);
  } finally {
    o.w.close();
  }
});

test('a search without hits says so; a list that cannot be read offers to try again', async () => {
  let fail = false;
  const o = await figs({
    '/v2/minifigs': (/** @type {string} */ u) =>
      fail
        ? { $status: 500, success: false, error: 'Liste weg', code: 'internal' }
        : /search=/.test(u)
          ? { success: true, figs: [], total: 0 }
          : { success: true, figs: PAGE1, total: 2 },
  });
  try {
    assert.ok(await waitFor(() => o.d.querySelector('#figs-list .parts-grid')), 'tiles drawn');
    assert.equal(o.d.getElementById('mf-val').textContent, '—');
    const search = o.d.getElementById('fig-search');
    search.value = 'zzz';
    search.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    assert.ok(await waitFor(() => /Keine Treffer für «zzz»/.test(o.d.getElementById('figs-list').textContent), 3000));
    fail = true;
    search.value = '';
    search.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    assert.ok(
      await waitFor(() => o.d.querySelector('#figs-list [data-click="loadMinifigs"]'), 3000),
      'try again offered',
    );
  } finally {
    o.w.close();
  }
});
