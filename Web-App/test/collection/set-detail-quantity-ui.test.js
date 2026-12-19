/**
 * The quantity in the set dialog (views/gallery/set-detail.js): "+" and "−" save after a short pause
 * or at once when the dialog closes, an increase names the estimated price of the new copy, a
 * decrease names the purchase that went and offers undo, a household account changes only its own
 * copies, and a link to a set outside the collection offers to add it.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  reportNewCopies() not called in changeQuantity() → red: “plus saves after a pause and names the
 *      estimated price”
 *   B  reportRemovedPurchase() not called → red: “minus names the purchase that went and can undo it”
 *   C  the MutationObserver that saves on closing removed → red: “closing right after a step saves at
 *      once”
 *   D  quantityPerAccount() sends no owner_user_id for another account → red: “in a household each
 *      account steps its own copies”
 *   E  detailFailed() shows the plain error also for 404 → red: “a set outside the collection is
 *      offered for adding”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const SN = '21318-1';
/** @param {number} quantity */
const set = (quantity, o = {}) => ({
  set_number: SN,
  name: 'Tree House',
  theme: 'Ideas',
  year: 2019,
  quantity,
  conditions: ['N'],
  added_at: '2026-11-01T10:00:00Z',
  instructions: /** @type {unknown[]} */ ([]),
  ...o,
});
/** @param {number} id */
const acq = (id, o = {}) => ({
  id,
  quantity: 1,
  purchase_price: 199.9,
  condition: 'N',
  created_at: '2026-11-01T10:00:00Z',
  owner_user_id: 1,
  price_estimated: true,
  currency: 'EUR',
  account_price: 199.9,
  ...o,
});

/** A server that keeps the quantity: PUT changes it, GET reads it back.
 * @param {{ quantity?: number, owners?: object[], answers?: object }} [o] */
function server(o = {}) {
  const st = { quantity: o.quantity ?? 1, puts: /** @type {unknown[]} */ ([]) };
  const owners = o.owners;
  const answers = {
    '/v2/sets': {
      success: true,
      sets: [set(st.quantity, { owners })],
      total: 1,
      themes: /** @type {unknown[]} */ ([]),
    },
    [`/v2/sets/${SN}`]: (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) => {
      if (req.method !== 'PUT') return { success: true, set: set(st.quantity, { owners }) };
      const body = JSON.parse(req.body);
      st.puts.push(body);
      const before = st.quantity;
      st.quantity = body.quantity ?? st.quantity + body.quantity_delta;
      return {
        success: true,
        quantity: st.quantity,
        ...(st.quantity < before ? { dropped: [acq(2, { created_at: '2026-11-20T10:00:00Z' })], trash: 5 } : {}),
      };
    },
    [`/v2/sets/${SN}/acquisitions`]: () => ({
      success: true,
      acquisitions: Array.from({ length: st.quantity }, (_, i) => acq(i + 1)),
    }),
    '/v2/trash/5/restore': { success: true },
    ...o.answers,
  };
  return { st, answers };
}

/** @param {import('../helpers/ui').Answers} answers */
async function openSet(answers) {
  const o = await openUi(answers);
  await waitFor(() => o.d.querySelector('#gallery [data-click="openModal"]'));
  o.d.querySelector('#gallery [data-click="openModal"]').click();
  assert.ok(await waitFor(() => o.d.getElementById('m-quantity')), 'the dialog shows the quantity');
  return o;
}

const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

test('plus saves after a pause and names the estimated price', async () => {
  const { st, answers } = server();
  const { w, d } = await openSet(answers);
  try {
    assert.equal(d.getElementById('m-qty').value, '1');
    d.querySelector('#m-quantity [data-click="mQtyDec"]').click();
    d.querySelector('#m-quantity [data-click="mQtyInc"]').click();
    assert.equal(d.getElementById('m-qty').value, '2', 'the field counts at once');
    assert.equal(st.puts.length, 0, 'not yet: one save per pause');
    assert.ok(await waitFor(() => st.puts.length === 1), 'saved after the pause');
    assert.deepEqual(st.puts[0], { quantity: 2 });
    assert.ok(await waitFor(() => toasts(d).includes('geschätztem Preis')), toasts(d));
    assert.match(toasts(d), /199,90|199\.90/);
    assert.ok(
      [...d.querySelectorAll('#toasts button')].some(b => b.textContent === 'Ändern'),
      'offers to change it',
    );
  } finally {
    w.close();
  }
});

test('minus names the purchase that went and can undo it', async () => {
  const { st, answers } = server({ quantity: 2 });
  const { w, d, calls } = await openSet(answers);
  try {
    d.querySelector('#m-quantity [data-click="mQtyDec"]').click();
    assert.ok(await waitFor(() => toasts(d).includes('entfernt')), toasts(d));
    assert.deepEqual(st.puts, [{ quantity: 1 }]);
    assert.match(toasts(d), /Kauf vom/);
    const undo = [...d.querySelectorAll('#toasts button')].find(b => b.textContent.includes('Rückgängig'));
    assert.ok(undo, 'undo offered');
    undo.click();
    assert.ok(await waitFor(() => calls.some(c => c.url.endsWith('/v2/trash/5/restore'))), 'restored from the trash');
  } finally {
    w.close();
  }
});

test('closing right after a step saves at once', async () => {
  const { st, answers } = server();
  const { w, d } = await openSet(answers);
  try {
    d.querySelector('#m-quantity [data-click="mQtyInc"]').click();
    d.querySelector('#set-modal [data-dialog-close]').click();
    assert.ok(await waitFor(() => st.puts.length === 1, 200), 'saved before the pause ended');
    assert.deepEqual(st.puts[0], { quantity: 2 });
  } finally {
    w.close();
  }
});

test('in a household each account steps its own copies', async () => {
  const owners = [
    { id: 1, username: 'anna', quantity: 1 },
    { id: 2, username: 'ben', quantity: 1 },
  ];
  const { st, answers } = server({
    quantity: 2,
    owners,
    answers: {
      '/v2/sets/household-members': {
        success: true,
        members: [
          { id: 1, username: 'anna', is_self: true, depth: 0 },
          { id: 2, username: 'ben', is_self: false, depth: 1 },
        ],
      },
    },
  });
  const { w, d } = await openSet(answers);
  try {
    const plusBen = await waitFor(() => d.querySelector('#m-quantity [data-account="2"] [data-arg2="1"]'));
    assert.ok(plusBen, 'a stepper per account');
    d.querySelector('#m-quantity [data-account="2"] [data-arg2="1"]').click();
    assert.ok(await waitFor(() => st.puts.length === 1), 'saved at once');
    assert.deepEqual(st.puts[0], { quantity_delta: 1, owner_user_id: 2 });
    d.querySelector('#m-quantity [data-account="1"] [data-arg2="1"]').click();
    assert.ok(await waitFor(() => st.puts.length === 2));
    assert.deepEqual(st.puts[1], { quantity_delta: 1 }, 'the own account needs no owner');
  } finally {
    w.close();
  }
});

test('a set outside the collection is offered for adding', async () => {
  const { w, d } = await openUi({
    '/v2/sets/10497-1': { $status: 404, success: false, code: 'not_found', error: 'Nicht gefunden' },
    '/v2/sets/10497-1/acquisitions': { success: true, acquisitions: [] },
  });
  try {
    w.location.hash = '#/set/10497-1';
    assert.ok(await waitFor(() => toasts(d).includes('nicht in deiner Sammlung')), toasts(d));
    assert.equal(d.getElementById('set-modal').classList.contains('open'), false, 'no empty dialog');
    [...d.querySelectorAll('#toasts button')].find(b => b.textContent === 'Hinzufügen').click();
    assert.ok(await waitFor(() => d.getElementById('add-num')?.value === '10497-1'), 'the number is filled in');
  } finally {
    w.close();
  }
});
