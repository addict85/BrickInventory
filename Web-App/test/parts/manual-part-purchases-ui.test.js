/**
 * The purchases of a part captured by hand in a household (components/manual-acquisitions.js), on the
 * real bundle in jsdom: each field of a purchase row goes to the part's own address, a price that is
 * not a number stays at the field, a refused write is reported, moving a purchase to another member
 * closes the dialogs, and a deleted purchase leaves the table.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  in manAcqWrite() the part URL built without the color → red: “each field is saved for this
 *      purchase” (no PUT on /3001/4/…)
 *   C  in manAcqBody() `if (!price.ok) return null;` removed → red: “a price that is not a number
 *      stays at the field”
 *   G  in manAcqDelete() the `deletedWithUndo` line removed → red: “a deleted purchase leaves the table, the last one
 *      closes it” (no undo); `acquisition.back = null` removed there → red: the same (the detail opens again)
 *   F  in manAcqWrite() `acquisition.back = null` before closeAcqModal() removed → red: “moving a
 *      purchase …” (“detail still open”: closing led back into the stale detail)

 *
 * Counter-checks (19.12.2026, intended):
 *   B  in renderManAcqBody() the owner column only for `members.length > 2` → red: “each field …”
 *      (no owner picker)
 *   D  the `field === 'owner'` block in manAcqWrite() removed → red: “moving a purchase …”
 *   E  in manAcqWrite() `showError(d)` removed → red: “a refused write is reported”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

const PART = '3001';
const COLOR = 4;
const BASE = `/v2/parts/${PART}/${COLOR}/acquisitions`;

/** @param {number} id @param {object} [o] */
const purchase = (id, o = {}) => ({
  id,
  quantity: 2,
  unit_price: 0.25,
  condition: 'N',
  created_at: '2026-11-01T10:00:00Z',
  owner_user_id: 1,
  ...o,
});

/** @param {{ refuse?: string }} [opt] */
function backend(opt = {}) {
  let list = [purchase(21), purchase(22, { condition: 'U', unit_price: 0.1 })];
  /** @type {{ method: string, id: number, body: any }[]} */
  const writes = [];
  const row = (/** @type {number} */ id) => (/** @type {string} */ _u, /** @type {any} */ o) => {
    const body = o.body && JSON.parse(o.body);
    writes.push({ method: o.method, id, body });
    if (o.method === 'DELETE') {
      list = list.filter(a => a.id !== id);
      return { success: true, new_quantity: list.length * 2, ...(list.length ? {} : { trash: [52] }) };
    }
    if (opt.refuse && body && opt.refuse in body)
      return { $status: 409, success: false, error: 'Kauf gesperrt', code: 'conflict' };
    return { success: true };
  };
  return {
    writes,
    answers: {
      '/v2/parts/manual': {
        success: true,
        parts: [
          { part_number: PART, part_name: 'Brick 2 x 2', color_id: COLOR, color_name: 'Red', quantity: 4, user_id: 1 },
        ],
      },
      '/v2/sets/household-members': {
        success: true,
        members: [
          { id: 1, username: 'anna', is_self: true, depth: 0 },
          { id: 2, username: 'bert', is_self: false, depth: 1 },
        ],
      },
      [BASE]: () => ({
        success: true,
        acquisitions: list,
        totals: { quantity: list.length * 2, total: 0.7 },
      }),
      [`${BASE}/21`]: row(21),
      [`${BASE}/22`]: row(22),
    },
  };
}

/** @param {import('../helpers/ui').Answers} answers */
async function openPurchases(answers) {
  const o = await openUi(answers);
  await switchTab(o.w, 'parts');
  const tile = `[data-click="openManDetail"][data-arg="part"][data-arg2="${PART}"]`;
  assert.ok(await waitFor(() => o.d.querySelector(tile)), 'part listed');
  o.d.querySelector(tile).click();
  assert.ok(await waitFor(() => o.d.querySelector('#man-detail-modal.open [data-click="openManAcqModal"]')));
  o.d.querySelector('#man-detail-modal [data-click="openManAcqModal"]').click();
  assert.ok(await waitFor(() => o.d.getElementById('acq-row-22')), 'purchase table shown');
  return o;
}

/** @param {import('../helpers/ui').Ui} o @param {Element} field @param {string} value @param {'blur' | 'change'} how */
function enter(o, field, value, how) {
  /** @type {HTMLInputElement} */ (field).value = value;
  if (how === 'blur') {
    field.dispatchEvent(new o.w.FocusEvent('blur', { bubbles: true }));
    field.dispatchEvent(new o.w.FocusEvent('focusout', { bubbles: true }));
  } else field.dispatchEvent(new o.w.Event('change', { bubbles: true }));
}
const puts = (/** @type {{ method: string, id: number, body: any }[]} */ writes) =>
  writes.filter(x => x.method === 'PUT');

test('each field is saved for this purchase', async () => {
  const { writes, answers } = backend();
  const o = await openPurchases(answers);
  try {
    const owner = o.d.querySelector('#acq-row-21 select[data-arg5="owner"]');
    assert.ok(owner, 'a household shows the owner picker');
    assert.equal(o.d.querySelector('#acq-row-22 select[data-arg5="cond"]').value, 'U');

    enter(o, o.d.getElementById('acq-price-21'), '0.30', 'blur');
    assert.ok(await waitFor(() => puts(writes).length === 1));
    enter(o, o.d.getElementById('acq-quantity-21'), '3', 'blur');
    assert.ok(await waitFor(() => puts(writes).length === 2));
    await waitFor(() => o.d.getElementById('acq-row-22'));
    enter(o, o.d.querySelector('#acq-row-22 select[data-arg5="cond"]'), 'N', 'change');
    assert.ok(await waitFor(() => puts(writes).length === 3));
    enter(o, o.d.getElementById('acq-price-22'), '', 'blur');
    assert.ok(await waitFor(() => puts(writes).length === 4));
    assert.deepEqual(
      puts(writes).map(x => [x.id, x.body]),
      [
        [21, { unit_price: 0.3 }],
        [21, { quantity: 3 }],
        [22, { condition: 'N' }],
        [22, { unit_price: null }],
      ],
    );
    assert.ok(
      await waitFor(() => o.calls.some(c => c.url.includes(`/v2/parts/${PART}/${COLOR}/price-history`))),
      'the market rows are reloaded for this part',
    );
  } finally {
    o.w.close();
  }
});

test('a price that is not a number stays at the field', async () => {
  const { writes, answers } = backend();
  const o = await openPurchases(answers);
  try {
    enter(o, o.d.getElementById('acq-price-21'), 'abc', 'blur');
    await tick(100);
    assert.equal(puts(writes).length, 0, 'nothing sent');
    const field = o.d.getElementById('acq-price-21');
    assert.equal(field.getAttribute('aria-invalid'), 'true');
  } finally {
    o.w.close();
  }
});

test('a refused write is reported', async () => {
  const { writes, answers } = backend({ refuse: 'condition' });
  const o = await openPurchases(answers);
  try {
    enter(o, o.d.querySelector('#acq-row-21 select[data-arg5="cond"]'), 'U', 'change');
    assert.ok(await waitFor(() => o.d.getElementById('toasts').textContent.includes('Kauf gesperrt')));
    assert.equal(puts(writes).length, 1);
  } finally {
    o.w.close();
  }
});

test('moving a purchase to another member closes the dialogs', async () => {
  const { writes, answers } = backend();
  const o = await openPurchases(answers);
  try {
    enter(o, o.d.querySelector('#acq-row-21 select[data-arg5="owner"]'), '2', 'change');
    assert.ok(await waitFor(() => o.d.getElementById('toasts').textContent.includes('Kaufpreis verschoben')));
    assert.deepEqual(puts(writes)[0], { method: 'PUT', id: 21, body: { owner_user_id: 2 } });
    await tick(200);
    assert.equal(o.d.getElementById('acq-modal').classList.contains('open'), false, 'purchases still open');
    assert.equal(o.d.getElementById('man-detail-modal').classList.contains('open'), false, 'detail still open');
  } finally {
    o.w.close();
  }
});

test('a deleted purchase leaves the table, the last one closes it', async () => {
  const { writes, answers } = backend();
  const o = await openPurchases(answers);
  try {
    const remove = async (/** @type {number} */ id, /** @type {RegExp} */ question) => {
      o.d.querySelector(`#acq-row-${id} [data-click="manAcqDelete"]`).click();
      await waitFor(() => o.d.getElementById('confirm-modal')?.classList.contains('open'));
      assert.match(o.d.getElementById('confirm-modal').textContent, question);
      o.d.getElementById('cd-confirm').click();
    };
    await remove(21, /Kaufpreis-Erfassung wirklich löschen/);
    assert.ok(await waitFor(() => !o.d.getElementById('acq-row-21')), 'row 21 still shown');
    assert.ok(o.d.getElementById('acq-row-22'), 'the other purchase stays');
    await remove(22, /«Brick 2 x 2» wird mitgelöscht/);
    assert.ok(await waitFor(() => !o.d.getElementById('acq-modal').classList.contains('open')), 'still open');
    assert.ok(await waitFor(() => o.d.querySelector('#toasts [data-trash="52"] [data-undo]')), 'no undo');
    assert.equal(o.d.getElementById('man-detail-modal').classList.contains('open'), false, 'detail still open');
    assert.deepEqual(
      writes.filter(x => x.method === 'DELETE').map(x => x.id),
      [21, 22],
    );
  } finally {
    o.w.close();
  }
});
