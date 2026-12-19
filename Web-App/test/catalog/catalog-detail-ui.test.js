/**
 * The detail of a catalog set, on the real bundle in jsdom: what it shows of the server's answer,
 * where its purchase link points (the exact item, or a search when the item is not unambiguous), how
 * an owned set changes the add button, and that the quick add on a card puts the cursor into the
 * quantity.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  in openCatModal() the link text always `catalog.buy_bricklink` → red: “an ambiguous item
 *      points to the search”
 *   B  the owned row (`catalog.owned`) no longer pushed → red: “an owned set says how many”
 *   C  in quickAddCatalogSet() the focus on #cat-m-qty removed → red: “quick add puts the cursor
 *      into the quantity”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
/** @param {string} setNumber @param {string} name */
const card = (setNumber, name) => ({ set_number: setNumber, name, year: 2020, theme_name: 'City', num_parts: 1200 });
const ANSWERS = {
  '/v2/catalog/meta': {
    success: true,
    themes: [{ id: 1, name: 'City', set_count: 2 }],
    year_min: 2020,
    year_max: 2020,
    year_counts: [{ year: 2020, n: 2 }],
  },
  '/v2/catalog/sets': {
    success: true,
    total: 2,
    page: 1,
    pages: 1,
    sets: [card('60200-1', 'Capital City'), card('5006-1', 'Gear Pack')],
  },
  '/v2/catalog/year-distribution': { success: true, years: /** @type {unknown[]} */ ([]) },
  '/v2/catalog/sets/60200-1': {
    success: true,
    set: {
      ...card('60200-1', 'Capital City'),
      minifigs: 7,
      owned: true,
      owned_quantity: 2,
      bricklink: {
        url: 'https://www.bricklink.com/v2/catalog/catalogitem.page?S=60200-1',
        exact: true,
        type: 'SET',
        number: '60200-1',
      },
    },
  },
  '/v2/catalog/sets/5006-1': {
    success: true,
    set: {
      ...card('5006-1', 'Gear Pack'),
      owned: false,
      bricklink: { url: 'https://www.bricklink.com/v2/search.page?q=5006', exact: false, type: 'GEAR', number: '5006' },
    },
  },
};

test('catalog set detail', async t => {
  const { w, d } = await openUi(ANSWERS, { language: 'en' });
  t.after(() => w.close());
  await switchTab(w, 'catalog');
  assert.ok(await waitFor(() => d.querySelector('#tab-catalog .sc[data-sn="5006-1"]')), 'catalog cards drawn');
  /** @param {string} setNumber */
  const open = async setNumber => {
    d.querySelector(`#tab-catalog .sc[data-sn="${setNumber}"]`).click();
    await waitFor(() => d.getElementById('cat-modal').dataset.setNumber === setNumber);
  };

  await t.test('an owned set says how many', async () => {
    await open('60200-1');
    assert.equal(text(d.getElementById('cat-m-tit')), 'Capital City');
    const rows = text(d.getElementById('cat-m-det'));
    assert.match(rows, /City/);
    assert.match(rows, /×2/);
    assert.equal(text(d.getElementById('cat-m-add')), w.I18N_EN['catalog.add_again']);
    assert.equal(d.getElementById('cat-m-bricklink').href, ANSWERS['/v2/catalog/sets/60200-1'].set.bricklink.url);
    d.querySelector('#cat-modal [data-click="closeCatModal"]').click();
    assert.equal(d.getElementById('cat-modal').classList.contains('open'), false);
  });

  await t.test('an ambiguous item points to the search', async () => {
    await open('5006-1');
    const link = d.getElementById('cat-m-bricklink');
    assert.equal(text(link), w.I18N_EN['catalog.search_bricklink']);
    assert.equal(link.title, w.I18N_EN['catalog.search_bricklink_hint']);
    assert.equal(text(d.getElementById('cat-m-add')), w.I18N_EN['catalog.add_to_gallery']);
    d.querySelector('#cat-modal [data-click="closeCatModal"]').click();
  });

  await t.test('quick add puts the cursor into the quantity', async () => {
    d.querySelector('#tab-catalog .sc[data-sn="5006-1"] [data-click="quickAddCatalogSet"]').click();
    assert.ok(await waitFor(() => d.activeElement?.id === 'cat-m-qty'), `focus on ${d.activeElement?.id}`);
    await tick(0);
    assert.equal(d.getElementById('cat-m-qty').value, '1');
  });
});
