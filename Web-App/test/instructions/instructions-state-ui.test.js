/**
 * The set detail without instructions says why, from GET …/instructions/fetch: the source
 * was unreachable, the search still runs, or the sources answered with nothing. Real bundle in jsdom.
 *
 * Counter-check (measured 01.12.2026, bundle rebuilt): set-detail.js no longer asks
 * …/instructions/fetch → red: “unreachable …” and “still searching …” (both read
 * „Keine automatischen Anleitungen gefunden.“).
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
  instructions: [],
};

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
    const { w, d } = await openUi({
      '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
      '/v2/sets/21318-1': { success: true, set: SET },
      '/v2/sets/21318-1/instructions/fetch': { success: true, state: fetch },
    });
    try {
      await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
      d.querySelector('#gallery [data-click="openModal"]').click();
      const box = () => d.querySelector('#m-instr [role="status"]');
      assert.ok(await waitFor(() => box()), 'the instructions area is drawn');
      assert.equal(box().textContent.trim(), expected, label);
    } finally {
      w.close();
    }
  });
