/**
 * The trash names a part's colour in the reader's language, on the real bundle in jsdom.
 *
 * Counter-checks (measured 02.12.2026, each on its own, bundle rebuilt):
 *   A  trash.js without colorName() (the English name shown) → red: “trash: the colour in German”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

test('trash: the colour in German', async () => {
  const { w, d } = await openUi({
    '/v2/trash': {
      success: true,
      entries: [
        {
          id: 5,
          type: 'teil',
          number: '3001',
          color_id: 0,
          color_name: 'Black',
          label: 'Brick 2 x 4',
          count: 250,
          user_id: 1,
          deleted_at: '2026-12-01T10:00:00Z',
          purge_at: '2026-12-31T10:00:00Z',
        },
      ],
    },
  });
  try {
    d.querySelector('#tab-more [data-more-id="trash"]').click();
    assert.ok(await waitFor(() => d.querySelector('#trash-list .pk-row')), 'trash row');
    const text = d.querySelector('#trash-list .pk-name').textContent.replace(/\s+/g, ' ').trim();
    assert.equal(text, '3001 · Brick 2 x 4 · Schwarz · Anzahl 250');
  } finally {
    w.close();
  }
});
