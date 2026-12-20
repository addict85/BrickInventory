/**
 * „Import und Export“ in an empty account offers no export: a ZIP of empty files looks like a failed export.
 * A sentence says why. With a wanted item only, the ZIP comes back, the Rebrickable export (sets only) not;
 * with a set both show. A failed request hides nothing.
 *
 * Counter-checks:
 *   A  registerView('data', …) removed → red “an empty account …” (the buttons stay)
 *   B  `listed` left out of the condition → red “a wanted item alone …” (ZIP hidden although there is data)
 *   C  the early return for a failed request removed → red “a failed request …” (buttons hidden)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, SIGNED_IN, view, waitFor } = require('../helpers/ui');

/** @param {Record<string, unknown>} answers */
async function dataPage(answers) {
  const o = await openUi(answers);
  await view(o.w, 'data');
  await waitFor(() => o.calls.some(c => /\/v2\/alerts$/.test(c.url)));
  await o.settle();
  const shown = (/** @type {string} */ sel) => !(/** @type {HTMLElement} */ (o.d.querySelector(sel)).hidden);
  return {
    o,
    state: {
      zip: shown('#data-export-zip'),
      rebrickable: shown('#tab-data .row[data-export-sets]'),
      empty: shown('#data-export-empty'),
    },
  };
}

const EMPTY = {
  '/v2/wanted': { success: true, item: /** @type {unknown[]} */ ([]), total: 0, page: 1, page_size: 1 },
  '/v2/alerts': { success: true, alerts: /** @type {unknown[]} */ ([]) },
};
const WANTED = { set_number: '99999-1', name: 'Burg', condition: 'N', user_id: 1 };

test('an empty account sees a sentence instead of the export buttons', async () => {
  const { o, state } = await dataPage(EMPTY);
  try {
    assert.deepEqual(state, { zip: false, rebrickable: false, empty: true });
    assert.match(o.d.getElementById('data-export-empty').textContent ?? '', /Noch nichts zu exportieren/);
  } finally {
    o.w.close();
  }
});

test('a wanted item alone brings the ZIP back, not the Rebrickable export', async () => {
  const { o, state } = await dataPage({
    ...EMPTY,
    '/v2/wanted': { success: true, item: [WANTED], total: 1, page: 1, page_size: 1 },
  });
  try {
    assert.deepEqual(state, { zip: true, rebrickable: false, empty: false });
  } finally {
    o.w.close();
  }
});

test('with a set both exports show', async () => {
  const { o, state } = await dataPage({
    ...EMPTY,
    '/v2/stats': { success: true, stats: { ...SIGNED_IN['/v2/stats'].stats, total_sets: 1, total_quantity: 1 } },
  });
  try {
    assert.deepEqual(state, { zip: true, rebrickable: true, empty: false });
  } finally {
    o.w.close();
  }
});

test('a failed request hides nothing', async () => {
  const { o, state } = await dataPage({
    ...EMPTY,
    '/v2/alerts': { $status: 500, success: false, error: 'x', code: 'internal' },
  });
  try {
    assert.deepEqual(state, { zip: true, rebrickable: true, empty: false });
  } finally {
    o.w.close();
  }
});
