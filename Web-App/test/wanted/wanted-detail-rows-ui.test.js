/**
 * The wanted list on the real bundle in jsdom: the detail has no empty account row, shimmers instead of „—“ while the catalog
 * loads and then shows the catalog's figure count; the list names what its price is.
 *
 * Counter-checks (measured 02.12.2026, each on its own, bundle rebuilt):
 *   A  in detailRows() the owner row again for every account (`...owner` → the row always) →
 *      red: “wanted detail: one account, no Konto row”
 *   B  the minifig row starts with DASH again instead of PENDING → red: “… shimmers until the
 *      catalog answers” and “a failed catalog request …”
 *   C  the catalog failure no longer clears the shimmer (`replaceWith(DASH)` dropped) → red: “a failed
 *      catalog request leaves a dash, not a shimmer”
 *   D  the price caption left out of the wanted row → red: “the list names what the price is”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

const ITEM = {
  set_number: '10276-1',
  name: 'Colosseum',
  condition: 'N',
  user_id: 1,
  year: 2020,
  num_parts: 9036,
  market_price: 1249,
  currency: 'CHF',
  created_at: '2026-12-02T08:00:00Z',
};
const CATALOG = { success: true, set: { set_number: '10276-1', name: 'Colosseum', theme_name: 'Icons', minifigs: 2 } };
const ONE = { success: true, members: [{ id: 1, username: 'anna', is_self: true, depth: 0 }] };
const TWO = {
  success: true,
  members: [
    { id: 1, username: 'anna', is_self: true, depth: 0 },
    { id: 2, username: 'ben', is_self: false, depth: 1 },
  ],
};

/** A response that waits until the test lets it go.
 * @param {{ success: boolean; set: { set_number: string; name: string; theme_name: string; minifigs: number; }; }} value
 */
function held(value) {
  /** @type {() => void} */
  let release;
  const p = new Promise(r => (release = () => r(value)));
  return { answer: () => p, release: () => release() };
}

/** @param {import('../helpers/ui').UiDocument} d @param {string} label */
const rowValue = (d, label) =>
  [...d.querySelectorAll('#mk-m-det .dr')]
    .find(r => r.querySelector('.dl')?.textContent.trim() === label)
    ?.querySelector('.dv');

/** @param {Record<string, unknown>} answers */
async function openWanted(answers) {
  const ui = await openUi({ '/v2/wanted': { success: true, item: [ITEM] }, ...answers });
  await switchTab(ui.w, 'wanted');
  assert.ok(await waitFor(() => ui.d.querySelector('#tab-wanted [data-click="openWantedDetail"]')), 'wanted row');
  return ui;
}

test('wanted detail: one account, no Konto row; the catalog row shimmers until the catalog answers', async () => {
  const catalog = held(CATALOG);
  const { w, d } = await openWanted({
    '/v2/sets/household-members': ONE,
    '/v2/catalog/sets/10276-1': catalog.answer,
  });
  try {
    d.querySelector('#tab-wanted [data-click="openWantedDetail"]').click();
    assert.ok(await waitFor(() => rowValue(d, 'Minifiguren')), 'detail rows');
    assert.equal(rowValue(d, 'Konto'), undefined, 'an empty Konto row for a single account');
    assert.ok(rowValue(d, 'Minifiguren').querySelector('.skeleton-value'), 'no shimmer while loading');
    assert.ok(rowValue(d, 'Thema').querySelector('.skeleton-value'), 'no shimmer for the theme');
    assert.ok(!rowValue(d, 'Minifiguren').textContent.includes('—'), 'a dash while loading');
    catalog.release();
    assert.ok(await waitFor(() => rowValue(d, 'Minifiguren').textContent.trim() === '2'), 'the catalog count');
    assert.equal(rowValue(d, 'Thema').textContent.trim(), 'Icons');
  } finally {
    w.close();
  }
});

test('wanted detail: a failed catalog request leaves a dash, not a shimmer', async () => {
  const { w, d } = await openWanted({
    '/v2/sets/household-members': ONE,
    '/v2/catalog/sets/10276-1': { $status: 404, success: false, code: 'set_not_in_catalog', error: 'nicht da' },
  });
  try {
    d.querySelector('#tab-wanted [data-click="openWantedDetail"]').click();
    assert.ok(await waitFor(() => rowValue(d, 'Minifiguren')?.textContent.trim() === '—'), 'the dash');
    assert.equal(d.querySelectorAll('#mk-m-det .skeleton-value').length, 0, 'shimmer left behind');
  } finally {
    w.close();
  }
});

test('wanted detail: in a household the Konto row offers the accounts', async () => {
  const { w, d } = await openWanted({ '/v2/sets/household-members': TWO, '/v2/catalog/sets/10276-1': CATALOG });
  try {
    assert.ok(await waitFor(() => d.querySelector('#tab-wanted [data-click="openWantedDetail"]')));
    await tick(50);
    d.querySelector('#tab-wanted [data-click="openWantedDetail"]').click();
    assert.ok(await waitFor(() => rowValue(d, 'Konto')), 'no Konto row in a household');
    assert.deepEqual(
      [...rowValue(d, 'Konto').querySelectorAll('option')].map(o => o.value),
      ['1', '2'],
    );
  } finally {
    w.close();
  }
});

test('the list names what the price is', async () => {
  const { w, d } = await openWanted({ '/v2/sets/household-members': ONE });
  try {
    const box = d.querySelector('#tab-wanted .mk-price-box');
    assert.ok(box, 'a caption box at the price');
    assert.equal(box.querySelector('.price-kind')?.textContent.trim(), 'Marktpreis (Neuware)');
    assert.match(box.querySelector('.mk-price')?.textContent || '', /1.249/);
  } finally {
    w.close();
  }
});
