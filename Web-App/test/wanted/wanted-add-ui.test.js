/**
 * Adding to the wanted list (views/wanted/wanted.js) in jsdom: the tab's form checks the set number
 * at its field, a new entry says whether the set is already in the collection, a second click says
 * "already on it", and searching filters and can be reset to the whole list.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  addWantedItem() without setNumberFieldValid() → red: “the form checks the number, a new entry
 *      names a set already owned” (POST with an invalid number)
 *   B  wantedAddedToast() ignores the owned set → red: same test (plain “Auf die Merkliste gesetzt”)
 *   C  wantedAddedToast() reports every addition as new → red: “a second click says it was already on
 *      the list”
 *   D  resetWantedFilter() leaves the search text → red: “search filters, reset shows the whole list”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

/** @param {string} sn */
const item = (sn, o = {}) => ({
  theme_id: /** @type {null} */ (null),
  set_number: sn,
  condition: 'N',
  created_at: '2026-12-01T10:00:00Z',
  user_id: 1,
  name: `Set ${sn}`,
  year: 2024,
  num_parts: 100,
  image_url: /** @type {null} */ (null),
  image_local: /** @type {null} */ (null),
  market_price: /** @type {null} */ (null),
  currency: 'EUR',
  owned: false,
  alarm: /** @type {null} */ (null),
  ...o,
});

/** @param {object} answers */
async function wanted(answers) {
  const o = await openUi({
    '/v2/wanted': (/** @type {string} */ url, /** @type {import('express').Request} */ req) => {
      if (req.method === 'POST') return { success: true, was_new: true, item: item('10497-1') };
      const q = new URL(String(url), 'http://x').searchParams.get('search');
      const all = [item('10497-1'), item('75192-1', { name: 'Millennium Falcon' })];
      return { success: true, item: q ? all.filter(i => i.name.includes(q)) : all, total: 2, page: 1, page_size: 50 };
    },
    ...answers,
  });
  await switchTab(o.w, 'wanted');
  assert.ok(await o.waitFor(() => o.d.querySelectorAll('#mk-list .mk-row').length === 2), 'the list arrived');
  return o;
}

const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

test('the form checks the number, a new entry names a set already owned', async () => {
  const { w, d, calls } = await wanted({
    '/v2/sets/10497-1': { success: true, set: { set_number: '10497-1', name: 'Galaxy Explorer', quantity: 2 } },
  });
  try {
    d.getElementById('mk-num').value = 'abc';
    d.getElementById('mk-add').click();
    assert.ok(await waitFor(() => d.getElementById('mk-num').getAttribute('aria-invalid') === 'true'), 'refused');
    assert.ok(!calls.some(c => c.method === 'POST'), 'nothing sent');
    d.getElementById('mk-num').value = '10497';
    d.getElementById('mk-cond').value = 'U';
    d.getElementById('mk-add').click();
    assert.ok(await waitFor(() => toasts(d).includes('schon in deiner Sammlung (×2)')), toasts(d));
    assert.deepEqual(
      JSON.parse(/** @type {import('../helpers/ui').UiCall} */ (calls.find(c => c.method === 'POST')).body).condition,
      'U',
    );
    assert.equal(d.getElementById('mk-num').value, '', 'field emptied');
  } finally {
    w.close();
  }
});

test('a second click says it was already on the list', async () => {
  const { w, d } = await wanted({
    '/v2/wanted': (/** @type {string} */ _url, /** @type {import('express').Request} */ req) =>
      req.method === 'POST'
        ? { success: true, was_new: false, item: item('10497-1') }
        : { success: true, item: [item('10497-1'), item('75192-1')], total: 2, page: 1, page_size: 50 },
  });
  try {
    d.getElementById('mk-num').value = '10497-1';
    d.getElementById('mk-add').click();
    assert.ok(await waitFor(() => toasts(d).includes('Stand schon auf der Merkliste')), toasts(d));
  } finally {
    w.close();
  }
});

test('search filters, reset shows the whole list', async () => {
  const { w, d } = await wanted({});
  try {
    const search = d.getElementById('mks');
    search.value = 'Falcon';
    search.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.ok(await waitFor(() => d.querySelectorAll('#mk-list .mk-row').length === 1), 'filtered');
    search.value = 'Nichts';
    search.dispatchEvent(new w.Event('input', { bubbles: true }));
    const reset = await waitFor(() =>
      d.querySelector('#mk-list [data-click="resetFilter"], #mk-list .empty-state button'),
    );
    assert.ok(reset, 'an empty search offers the way back');
    assert.match(d.getElementById('mk-list').textContent, /Nichts/);
    d.querySelector('#mk-list .empty-state button').click();
    assert.ok(await waitFor(() => d.querySelectorAll('#mk-list .mk-row').length === 2), 'the whole list again');
    assert.equal(search.value, '');
  } finally {
    w.close();
  }
});
