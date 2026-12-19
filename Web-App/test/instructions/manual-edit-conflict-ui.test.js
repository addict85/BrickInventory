/**
 * Web edits of manual parts and minifigs send the version they were loaded with (If-Match), follow the
 * version of each answer, and settle a 409 edit_conflict with the user instead of losing the input.
 * In jsdom with the real bundle; the server answers are scripted per request.
 *
 * Counter-checks (each alone, reverted):
 *   A  `headers` dropped from the api() call in writeEntry (public/js/components/manual-items.js) → red
 *      “the quantity goes out with the loaded version …” (no If-Match).
 *   B  `if (d?.success && d.version) adoptState(…)` removed → red at the second save (If-Match "11"
 *      instead of "12": the edit would conflict with itself).
 *   C  `version = d.current.version` removed from the overwrite branch → red “overwrite anyway …”
 *      (the retry carries the stale version again).
 *   D  `await showServerState?.(d.current)` removed → red “reload puts the server state …” (field stays 5).
 *   E  writeEntry without the per-entry queue (writeOnce directly) → red at the second save: it left
 *      before the first answer, on version "11".
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

const FIG = { fig_number: 'fig-vc-1', fig_name: 'Figur', quantity: 2, version: '11', user_id: 1 };
const PART = { part_number: '3001vc', color_id: 5, part_name: 'Stein', quantity: 3, version: '21', user_id: 1 };

/** A 409 as the server sends it, with the entry as the list shows it now. @param {object} current */
const conflict = current => ({
  $status: 409,
  success: false,
  code: 'edit_conflict',
  error: 'Der Eintrag wurde inzwischen anderswo geändert.',
  current,
});

/** The If-Match header of a recorded request. @param {{ headers: Record<string, string> }} call */
const ifMatch = call => call.headers['If-Match'] ?? null;

/** Picks an option in the conflict dialog and confirms it. @param {import('../helpers/ui').UiDocument} d @param {string | null} value */
async function choose(d, value) {
  assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'no conflict dialog');
  assert.equal(d.getElementById('cd-title').textContent, 'Dieser Eintrag wurde inzwischen anderswo geändert.');
  if (value === null) {
    d.getElementById('cd-cancel').click();
    return;
  }
  /** @type {HTMLInputElement} */ (d.querySelector(`#cd-choice input[value="${value}"]`)).click();
  d.getElementById('cd-confirm').click();
}

/** Opens the detail dialog of the manual minifig, the PUT answers scripted by [put].
 * @param {(o: import('../helpers/ui').UiRequest) => unknown} put */
async function figDialog(put) {
  const ui = await openUi({
    '/v2/minifigs/manual': { success: true, figs: [FIG] },
    '/v2/minifigs/fig-vc-1': (/** @type {string} */ _url, /** @type {import('../helpers/ui').UiRequest} */ o) => put(o),
  });
  await switchTab(ui.w, 'minifigs');
  assert.ok(await ui.waitFor(() => ui.d.querySelector('#manual-figs-list [data-click="openManDetail"]')));
  ui.d.querySelector('#manual-figs-list [data-click="openManDetail"]').click();
  assert.ok(await ui.waitFor(() => ui.d.getElementById('man-det-qty')), 'no quantity field');
  const puts = () => ui.calls.filter(c => c.method === 'PUT' && c.url.includes('/v2/minifigs/fig-vc-1'));
  /** @param {string} n */
  const save = async n => {
    const before = puts().length;
    const field = ui.d.getElementById('man-det-qty');
    field.value = n;
    field.dispatchEvent(new ui.w.Event('change', { bubbles: true }));
    assert.ok(await ui.waitFor(() => puts().length > before), 'no PUT');
  };
  return { ...ui, puts, save };
}

test('the quantity goes out with the loaded version, and the next save with the answered one', async () => {
  let next = 12;
  const { w, puts, save } = await figDialog(() => ({ success: true, quantity: 3, version: String(next++) }));
  try {
    await save('3');
    assert.equal(ifMatch(puts()[0]), '"11"');
    await save('4');
    assert.equal(ifMatch(puts()[1]), '"12"', 'the second save names the version of the first answer');
  } finally {
    w.close();
  }
});

test('overwrite anyway retries on the version of the server', async () => {
  const { w, d, puts, save } = await figDialog(o =>
    o.headers?.['If-Match'] === '"15"'
      ? { success: true, quantity: 5, version: '16' }
      : conflict({ ...FIG, quantity: 7, version: '15' }),
  );
  try {
    await save('5');
    await choose(d, 'overwrite');
    assert.ok(await waitFor(() => puts().length === 2), 'no retry');
    assert.equal(ifMatch(puts()[1]), '"15"');
    assert.deepEqual(JSON.parse(puts()[1].body), { quantity: 5 }, 'with the input of the user');
  } finally {
    w.close();
  }
});

test('reload puts the server state into the form, cancel keeps the input', async () => {
  const { w, d, puts, save } = await figDialog(() => conflict({ ...FIG, quantity: 7, version: '15' }));
  try {
    await save('5');
    await choose(d, null);
    await new Promise(r => setTimeout(r, 50));
    assert.equal(d.getElementById('man-det-qty').value, '5', 'cancel keeps what the user typed');
    assert.equal(puts().length, 1, 'and sends nothing more');

    await save('5');
    await choose(d, 'reload');
    assert.ok(await waitFor(() => d.getElementById('man-det-qty').value === '7'), 'the server quantity is shown');
    assert.equal(puts().length, 2);
  } finally {
    w.close();
  }
});

test('a tile delete carries the version; delete anyway uses the server one', async () => {
  const { w, d, calls } = await openUi({
    '/v2/parts/manual': { success: true, parts: [PART] },
    '/v2/parts/3001vc/5': (/** @type {string} */ _url, /** @type {{ headers: { [x: string]: string; }; }} */ o) =>
      o.headers['If-Match'] === '"22"'
        ? { success: true, trash: [1] }
        : conflict({ ...PART, quantity: 9, version: '22' }),
  });
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => d.querySelector('[data-click="deleteManualPartStop"]')), 'no delete on the tile');
    d.querySelector('[data-click="deleteManualPartStop"]').click();
    await choose(d, 'overwrite');
    const deletes = () => calls.filter(c => c.method === 'DELETE' && c.url.includes('/v2/parts/3001vc/5'));
    assert.ok(await waitFor(() => deletes().length === 2), 'no second delete');
    assert.deepEqual(deletes().map(ifMatch), ['"21"', '"22"']);
  } finally {
    w.close();
  }
});
