/**
 * The dialog of a part or figure from sets (views/parts/set-parts.js) in jsdom, opened as a row does:
 * gaps in the server's rows get stand-ins (set without name, quantity or image), a spare part and its
 * category are named, a figure without header shows its number, a refused storage location is
 * reported, an answer after closing changes nothing, and a set row leads to the set.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   B  in itemRows() the spare row removed → red: same test
 *   C  in openSetItemDetail() the `!modal.classList.contains('open')` check removed → red: “an answer
 *      after closing changes nothing”
 *
 * Counter-checks (19.12.2026, intended):
 *   A  in usedInList() `s.set_name || ''` → `s.set_name` → red: “gaps in the rows get stand-ins” (“null”)
 *   D  savePartLocation() without showError → red: “a refused storage location is reported”
 *   E  openSetFromItem() without closeSetItemDetail() → red: “a set row leads to the set”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

const ITEM = {
  number: '3001',
  name: 'Brick 2 x 4',
  color_id: 4,
  color_name: 'Red',
  color_hex: /** @type {null} */ (null),
  category_name: 'Bricks',
  image_local: /** @type {null} */ (null),
  image_url: 'https://cdn.rebrickable.com/media/parts/3001.png',
  is_spare: true,
  storage: 'Kiste 1',
  owner_ids: [1],
  total_quantity: 6,
};
const SETS = [
  {
    set_number: '10294-1',
    set_name: 'Titanic',
    quantity: 4,
    owner_user_id: 1,
    image_url: 'https://cdn.rebrickable.com/media/sets/10294-1.jpg',
  },
  { set_number: '6020-1', set_name: /** @type {null} */ (null), quantity: 0, owner_user_id: 1 },
];
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

/** @param {import('../helpers/ui').Ui} o @param {string} type @param {string} id @param {string} color */
function open(o, type, id, color) {
  const button = o.d.createElement('button');
  Object.assign(button.dataset, { click: 'openSetItemDetail', arg: type, arg2: id, arg3: color });
  o.d.body.append(button);
  button.click();
  button.remove();
}
const body = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('setitem-body');

test('gaps in the rows get stand-ins; spare part and category are named', async () => {
  const o = await openUi({ '/v2/parts/3001/4/sets': { success: true, item: ITEM, sets: SETS } });
  try {
    open(o, 'part', '3001', '4');
    assert.ok(await waitFor(() => body(o.d).querySelector('.sp-table')), 'the sets are listed');
    const rows = [...body(o.d).querySelectorAll('.sp-table tr')].map(r => r.textContent.replace(/\s+/g, ' ').trim());
    assert.match(rows[1], /^6020-1 ×0$/);
    assert.doesNotMatch(body(o.d).textContent, /null|undefined/);
    assert.match(body(o.d).textContent, /Ersatzteil/);
    assert.match(o.d.getElementById('setitem-sub').textContent, /3001 · Rot/);
    assert.equal(o.d.getElementById('setitem-img').hidden, false);
    assert.equal(o.d.getElementById('setitem-storage').dataset.owners, '1');
  } finally {
    o.w.close();
  }
});

test('a figure without header shows its number and says it is in no set', async () => {
  const o = await openUi({ '/v2/minifigs/fig-000123/sets': { success: true, item: null, sets: [] } });
  try {
    open(o, 'fig', 'fig-000123', 'x');
    assert.ok(await waitFor(() => /×0/.test(body(o.d).textContent)), body(o.d).textContent);
    assert.equal(o.d.getElementById('setitem-tit').textContent, 'fig-000123');
    assert.equal(o.d.getElementById('setitem-img').hidden, true);
    assert.equal(o.d.getElementById('setitem-storage'), null, 'a figure has no storage field here');
  } finally {
    o.w.close();
  }
});

test('a refused storage location is reported', async () => {
  const o = await openUi({
    '/v2/parts/3001/4/sets': { success: true, item: { ...ITEM, owner_ids: [] }, sets: SETS },
    '/v2/parts/3001/4/storage': { $status: 400, success: false, error: 'Ort zu lang', code: 'invalid' },
  });
  try {
    open(o, 'part', '3001', '4');
    assert.ok(await waitFor(() => o.d.getElementById('setitem-storage')));
    const field = o.d.getElementById('setitem-storage');
    field.value = 'Regal';
    field.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => toasts(o.d).includes('Ort zu lang')));
  } finally {
    o.w.close();
  }
});

test('an answer after closing changes nothing; the backdrop closes', async () => {
  /** @type {(v: unknown) => void} */
  let release = () => {};
  const o = await openUi({
    '/v2/parts/3001/4/sets': () => new Promise(r => (release = () => r({ success: true, item: ITEM, sets: SETS }))),
  });
  try {
    open(o, 'part', '3001', '4');
    await tick(20);
    const modal = o.d.getElementById('setitem-modal');
    assert.ok(modal.classList.contains('open'));
    modal.dispatchEvent(new o.w.MouseEvent('click', { bubbles: true }));
    assert.equal(modal.classList.contains('open'), false, 'a click beside the dialog closes it');
    release(undefined);
    await tick(50);
    assert.equal(o.d.getElementById('setitem-tit').textContent, '3001', 'the late answer wrote nothing');
  } finally {
    o.w.close();
  }
});

test('a set row leads to the set', async () => {
  const o = await openUi({
    '/v2/parts/3001/4/sets': { success: true, item: ITEM, sets: SETS },
    '/v2/sets/10294-1': {
      success: true,
      set: { set_number: '10294-1', name: 'Titanic', quantity: 1, instructions: [] },
    },
  });
  try {
    open(o, 'part', '3001', '4');
    assert.ok(await waitFor(() => body(o.d).querySelector('[data-click="openSetFromItem"]')));
    body(o.d).querySelector('[data-click="openSetFromItem"]').click();
    assert.equal(o.d.getElementById('setitem-modal').classList.contains('open'), false);
    assert.ok(await waitFor(() => o.d.getElementById('set-modal').classList.contains('open')), 'the set opens');
  } finally {
    o.w.close();
  }
});
