/**
 * The purchases of a figure captured by hand, on the real bundle in jsdom: from the figure's detail
 * into the shared purchase dialog, a changed price goes to the server for exactly that purchase, a
 * deleted purchase leaves the table and the last one closes the dialog.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  in manAcqBody() (manual-acquisitions.js) the price written as `unit_price: price.value + 1` →
 *      red: “a changed price is saved for this purchase”
 *   B  in manAcqDelete() `renderManAcqBody(…)` after the delete skipped → red: “a deleted purchase
 *      leaves the table”
 *   C  in manAcqDelete() `if (!acqs.length) { closeAcqModal(); … }` removed → red: “deleting the
 *      last purchase closes the dialog”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

const FIG = 'fig-900';
/** @param {number} id @param {number} unitPrice */
const acquisition = (id, unitPrice) => ({
  id,
  quantity: 1,
  unit_price: unitPrice,
  condition: 'N',
  created_at: '2026-11-01T10:00:00Z',
});

/** A figure captured by hand with two purchases; the server side keeps the list. */
function backend() {
  let list = [acquisition(11, 4.5), acquisition(12, 6)];
  /** @type {{ method: any; id: number; body: any; }[]} */
  const writes = [];
  const listAnswer = () => ({
    success: true,
    acquisitions: list,
    totals: { quantity: list.length, total: list.reduce((n, a) => n + a.unit_price, 0) },
  });
  return {
    writes,
    answers: {
      '/v2/minifigs/manual': {
        success: true,
        figs: [{ fig_number: FIG, fig_name: 'Hand Figure', quantity: 2, user_id: 1, version: 'v1' }],
      },
      [`/v2/minifigs/${FIG}/acquisitions`]: listAnswer,
      [`/v2/minifigs/${FIG}/acquisitions/11`]: (
        /** @type {string} */ _url,
        /** @type {import('../helpers/ui').UiRequest} */ o,
      ) => {
        writes.push({ method: o.method, id: 11, body: o.body && JSON.parse(o.body) });
        if (o.method === 'DELETE') list = list.filter(a => a.id !== 11);
        return { success: true, new_quantity: list.length };
      },
      [`/v2/minifigs/${FIG}/acquisitions/12`]: (
        /** @type {string} */ _url,
        /** @type {import('../helpers/ui').UiRequest} */ o,
      ) => {
        writes.push({ method: o.method, id: 12, body: o.body && JSON.parse(o.body) });
        if (o.method === 'DELETE') list = list.filter(a => a.id !== 12);
        return { success: true, new_quantity: list.length };
      },
      '/v2/sets/household-members': { success: true, members: [{ id: 1, username: 'anna' }] },
    },
  };
}

/** Confirms the open delete prompt (confirm-prompt.js). @param {import('../helpers/ui').UiDocument} d */
async function confirmDelete(d) {
  await waitFor(() => d.getElementById('confirm-modal')?.classList.contains('open'));
  d.getElementById('cd-confirm').click();
}

test('purchases of a figure captured by hand', async t => {
  const { writes, answers } = backend();
  const { w, d } = await openUi(answers);
  t.after(() => w.close());
  await switchTab(w, 'minifigs');
  assert.ok(await waitFor(() => d.querySelector(`[data-click="openManDetail"][data-arg2="${FIG}"]`)), 'figure listed');
  d.querySelector(`[data-click="openManDetail"][data-arg2="${FIG}"]`).click();
  assert.ok(await waitFor(() => d.querySelector('#man-detail-modal.open [data-click="openManAcqModal"]')));
  d.querySelector('#man-detail-modal [data-click="openManAcqModal"]').click();
  assert.ok(await waitFor(() => d.getElementById('acq-row-12')), 'purchase table shown');

  await t.test('a changed price is saved for this purchase', async () => {
    const field = d.getElementById('acq-price-12');
    field.value = '7.25';
    field.dispatchEvent(new w.FocusEvent('blur', { bubbles: true }));
    field.dispatchEvent(new w.FocusEvent('focusout', { bubbles: true }));
    assert.ok(await waitFor(() => writes.some(x => x.method === 'PUT')), 'no PUT');
    assert.deepEqual(
      writes.filter(x => x.method === 'PUT'),
      [{ method: 'PUT', id: 12, body: { unit_price: 7.25 } }],
    );
  });

  await t.test('a deleted purchase leaves the table', async () => {
    d.querySelector('#acq-row-11 [data-click="manAcqDelete"]').click();
    await confirmDelete(d);
    assert.ok(await waitFor(() => !d.getElementById('acq-row-11')), 'row 11 still shown');
    assert.ok(d.getElementById('acq-row-12'), 'the other purchase stays');
    assert.ok(d.getElementById('acq-modal').classList.contains('open'));
  });

  await t.test('deleting the last purchase closes the dialog', async () => {
    d.querySelector('#acq-row-12 [data-click="manAcqDelete"]').click();
    await confirmDelete(d);
    assert.ok(await waitFor(() => !d.getElementById('acq-modal').classList.contains('open')), 'dialog stays open');
    await tick(20);
    assert.deepEqual(
      writes.filter(x => x.method === 'DELETE').map(x => x.id),
      [11, 12],
    );
  });
});
