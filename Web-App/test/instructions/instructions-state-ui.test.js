/**
 * The set detail without instructions says why, from GET …/instructions/fetch: the source
 * was unreachable, the search still runs, or the sources answered with nothing. Real bundle in jsdom.
 *
 * The text is no live region (it would be read out on every open), and offline it says the source
 * is unreachable instead of “none found”.
 *
 * Counter-checks (bundle rebuilt): set-detail.js no longer asks …/instructions/fetch → red:
 * “unreachable …” and “still searching …” (both read „Keine automatischen Anleitungen gefunden.“);
 * (16.12.2026) role="status" back on the empty text in set-instructions.js → red: every case
 * (“no live region”); isOffline() no longer asked in showInstructions → red: “offline”
 * (reads „Keine automatischen Anleitungen gefunden.“).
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
  instructions: /** @type {unknown[]} */ ([]),
};

/** Opens the set detail and waits for the expected empty text of the instructions.
 * @param {string} fetch @param {string} expected @param {boolean} [offline] */
async function emptyText(fetch, expected, offline = false) {
  const { w, d } = await openUi({
    '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
    '/v2/sets/21318-1': { success: true, set: SET },
    '/v2/sets/21318-1/instructions/fetch': { success: true, state: fetch },
  });
  try {
    await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
    if (offline) {
      Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => false });
      w.dispatchEvent(new w.Event('offline'));
    }
    d.querySelector('#gallery [data-click="openModal"]').click();
    const box = () => d.querySelector('#m-instr .instr-empty');
    // The answer of …/fetch replaces the first text.
    await waitFor(() => box()?.textContent.trim() === expected);
    assert.ok(box(), 'the instructions area is drawn');
    return { text: box().textContent.trim(), live: !!box().closest('[role="status"], [aria-live]') };
  } finally {
    w.close();
  }
}

for (const [fetch, expected, label] of [
  [
    'unreachable',
    'Anleitungen gerade nicht abrufbar (Quelle nicht erreichbar). Später «Anleitungen neu laden».',
    'unreachable …',
  ],
  ['pending', 'Anleitungen werden gesucht …', 'still searching …'],
  ['none', 'Keine automatischen Anleitungen gefunden.', 'none found'],
])
  test(`instructions in the set detail: ${label}`, async () => {
    const box = await emptyText(fetch, expected);
    assert.equal(box.text, expected, label);
    assert.equal(box.live, false, 'no live region');
  });

test('instructions in the set detail: offline', async () => {
  const expected = 'Anleitungen gerade nicht abrufbar (Quelle nicht erreichbar). Später «Anleitungen neu laden».';
  assert.equal((await emptyText('none', expected, true)).text, expected);
});
