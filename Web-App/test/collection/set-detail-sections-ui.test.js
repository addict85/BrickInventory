/**
 * The set dialog folds into sections: the overview stays, "Preise" (price alert and history) and
 * "Anleitungen" are <details> the user can close, and a closed section stays closed for the next
 * set. Saving the price alert says what was saved, next to the field. Real bundle in jsdom.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  the alert row back in the overview list (setDetailHtml) → red: “the price alert sits in
 *      Preise”
 *   B  applySections() not called in openModal() → red: “a closed section stays closed for the
 *      next set”; the toggle listener removed → red: the same test (nothing stored)
 *   D  openModal() shows the placeholder instead of the card's picture → red: “the dialog shows the card's
 *      picture …”; the alert fold left open → red: the same test (fold open)
 *   C  sendAlert() with reportAtField(state) without a text → red: “saving the alert says what was
 *      saved” (only “Gespeichert”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const SET = {
  set_number: '21318-1',
  name: 'Tree House',
  theme: 'Ideas',
  year: 2019,
  quantity: 1,
  conditions: ['N'],
  added_at: '2026-11-01T10:00:00Z',
  instructions: [{ id: 1, url: '/x.pdf', description: 'Heft 1', is_manual: true }],
};

async function openSet() {
  const o = await openUi({
    '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
    '/v2/sets/21318-1': { success: true, set: SET },
    '/v2/sets/21318-1/alert': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ opt) =>
      opt.method === 'PUT'
        ? { success: true, alert: { condition: 'N', direction: 'below', threshold: 120, triggered: false } }
        : { success: true, alerts: /** @type {unknown[]} */ ([]) },
  });
  await waitFor(() => o.d.querySelector('#gallery [data-click="openModal"]'));
  o.d.querySelector('#gallery [data-click="openModal"]').click();
  await waitFor(() => o.d.getElementById('m-alert-val'));
  return o;
}

test('the price alert sits in Preise, the instructions in their own section', async () => {
  const { w, d } = await openSet();
  try {
    const prices = d.getElementById('m-sec-prices');
    assert.equal(prices.tagName, 'DETAILS');
    assert.equal(prices.querySelector('summary').textContent.trim(), 'Preise');
    assert.ok(prices.contains(d.getElementById('m-alert-val')), 'price alert outside “Preise”');
    assert.ok(prices.contains(d.getElementById('m-sparkline-content')), 'price history outside “Preise”');
    assert.equal(d.querySelector('#m-det #m-alert-val'), null, 'price alert still in the overview');
    const instr = d.getElementById('m-sec-instr');
    assert.equal(instr.querySelector('summary').textContent.replace(/\s+/g, ' ').trim(), 'Anleitungen (1)');
  } finally {
    w.close();
  }
});

test("the dialog shows the card's picture, overview first, the price alert folded", async () => {
  // The detail answer names another picture than the list: the dialog stays with the card's.
  const CARD = 'https://cdn.rebrickable.com/media/sets/21318-1.jpg';
  const OTHER = 'https://cdn.rebrickable.com/media/sets/21318-1-other.jpg';
  const o = await openUi({
    '/v2/sets': { success: true, sets: [{ ...SET, image_url: CARD }], total: 1, themes: [] },
    '/v2/sets/21318-1': { success: true, set: { ...SET, image_url: OTHER } },
    '/v2/sets/21318-1/alert': { success: true, alerts: [] },
  });
  const { w, d } = o;
  try {
    await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
    /** @type {HTMLElement} */ (d.querySelector('#gallery [data-click="openModal"]')).click();
    await waitFor(() => d.getElementById('m-alert-val'));
    assert.deepEqual(
      [...d.querySelectorAll('#set-modal details.m-section > summary')].map(s =>
        (s.textContent || '').replace(/\s+/g, ' ').trim(),
      ),
      ['Übersicht', 'Preise', 'Anleitungen (1)'],
    );
    const shown = decodeURIComponent(/** @type {HTMLImageElement} */ (d.getElementById('m-img')).src);
    assert.ok(shown.includes('21318-1.jpg'), `dialog image ${shown}`);
    assert.ok(!shown.includes('other'), 'the detail answer replaced the card picture');
    assert.equal(/** @type {HTMLDetailsElement} */ (d.getElementById('m-alert-fold')).open, false);
  } finally {
    w.close();
  }
});

test('a closed section stays closed for the next set', async () => {
  const { w, d } = await openSet();
  try {
    const instr = d.getElementById('m-sec-instr');
    instr.open = false;
    instr.dispatchEvent(new w.Event('toggle'));
    assert.equal(w.localStorage.getItem('bim_set_sections_closed'), 'instructions');
    // The next set (another page load reads the same storage) opens with the section closed.
    instr.open = true;
    w.localStorage.setItem('bim_set_sections_closed', 'instructions');
    d.querySelector('#set-modal [data-dialog-close]').click();
    d.querySelector('#gallery [data-click="openModal"]').click();
    assert.equal(d.getElementById('m-sec-instr').open, false);
    assert.equal(d.getElementById('m-sec-prices').open, true);
  } finally {
    w.localStorage.clear();
    w.close();
  }
});

test('saving the alert says what was saved', async () => {
  const { w, d } = await openSet();
  try {
    const field = d.getElementById('m-alert-val');
    field.value = '120';
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    const status = () => d.querySelector('#m-sec-prices .field-status')?.textContent ?? '';
    assert.ok(await waitFor(() => status() !== ''), 'no confirmation');
    assert.match(status(), /Gespeichert: Meldung, wenn der Preis unter .*120[.,]00.* fällt\./);
  } finally {
    w.close();
  }
});
