/**
 * The footers of the four detail dialogs — what stands there and how big it is.
 *
 * Counter-checks (all three performed):
 *   1. `btn-sm` reset on #man-detail-del            → step 1 red.
 *   2. the BrickLink button copied back into the set modal → step 2 red (22.11.2026 in the bundle:
 *      `<a id="m-bricklink" href="https://www.bricklink.com/">` in #set-modal → red “the set detail …”).
 *   3. the “back" button reinserted in #man-detail-modal → step 3 red.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

test('the set detail no longer shows purchase addresses', async () => {
  // Real bundle in jsdom: whoever owns the set gets no shop link; the catalog detail (not owned yet) does.
  const { openUi, switchTab, waitFor } = require('./helpers/ui');
  const SET = { set_number: '10294-1', name: 'Titanic', year: 2021, quantity: 1, conditions: ['N'], condition: 'N' };
  const { w, d } = await openUi({
    '/v2/sets': { success: true, total: 1, themes: [], sets: [SET] },
    '/v2/sets/10294-1': { success: true, set: SET },
    '/v2/catalog/meta': { success: true, themes: [], year_min: 2021, year_max: 2021, year_counts: [] },
    '/v2/catalog/sets': { success: true, total: 1, sets: [{ set_number: '10294-1', name: 'Titanic', year: 2021 }] },
    '/v2/catalog/sets/10294-1': {
      success: true,
      set: {
        set_number: '10294-1',
        name: 'Titanic',
        year: 2021,
        bricklink: {
          url: 'https://www.bricklink.com/v2/catalog/catalogitem.page?S=10294-1',
          exact: true,
          type: 'SET',
          number: '10294-1',
        },
      },
    },
  });
  const shopLinks = id =>
    [...d.querySelectorAll(`#${id} a[href]`)].filter(a => /bricklink\.com|vergleich|compare/i.test(a.href + a.id));
  try {
    assert.ok(await waitFor(() => d.querySelector('#gallery [data-click="openModal"]')));
    d.querySelector('#gallery [data-click="openModal"]').click();
    assert.ok(await waitFor(() => d.getElementById('set-modal')?.classList.contains('open')), 'set detail');
    assert.deepEqual(
      shopLinks('set-modal').map(a => a.id),
      [],
    );
    await switchTab(w, 'catalog');
    assert.ok(await waitFor(() => d.querySelector('[data-click="openCatModal"]')), 'catalog tile');
    d.querySelector('[data-click="openCatModal"]').click();
    assert.ok(await waitFor(() => /bricklink\.com/.test(d.getElementById('cat-m-bricklink')?.href ?? '')));
    assert.notEqual(d.getElementById('cat-m-bricklink').style.display, 'none');
  } finally {
    w.close();
  }
});

/**
 * Title and footer bar of the dialogs stay in place when scrolling.
 *
 * Counter-checks (performed):
 *   a) a <div> put around the body of #set-modal     -> step 1 red.
 *   b) `position:sticky` removed from .mhd           -> step 2 red.
 *   c) the negative offset set to 0                  -> step 2 red.
 *   d) the padding variables removed from .modal     -> step 2 red.
 */
