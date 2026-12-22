/**
 * Deleting a pending wanted item offers undo in the toast, and undo creates it again, on the real bundle in jsdom.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  undo removed in the toast of deleteWantedItem → red: “delete pending item”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

test('delete pending item: undo creates it again', async () => {
  const { w, d, calls } = await openUi({
    '/v2/wanted': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ o) =>
      o.method === 'POST'
        ? { success: true, item: { set_number: '10276-1', condition: 'N', user_id: 1, name: 'Colosseum' } }
        : { success: true, item: [{ set_number: '10276-1', condition: 'N', user_id: 1, name: 'Colosseum' }] },
  });
  try {
    await switchTab(w, 'wanted');
    await waitFor(() => d.querySelector('.mk-row .delbtn'));
    d.querySelector('.mk-row .delbtn').click();
    await waitFor(() => [...d.querySelectorAll('#toasts button')].some(b => /Rückgängig/.test(b.textContent)));
    [...d.querySelectorAll('#toasts button')].find(b => /Rückgängig/.test(b.textContent)).click();
    await waitFor(() => calls.some(a => a.method === 'POST' && a.url.endsWith('/v2/wanted')));
    const fresh = calls.find(a => a.method === 'POST' && a.url.endsWith('/v2/wanted'));
    assert.ok(fresh);
    assert.deepEqual(JSON.parse(fresh.body), { set_number: '10276-1', condition: 'N', owner_user_id: 1 });
  } finally {
    w.close();
  }
});
