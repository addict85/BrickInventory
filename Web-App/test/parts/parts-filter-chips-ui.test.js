/**
 * The parts filter bar: colour, category and location sit behind „Filter (n)“ with visible labels, and each
 * active filter shows as a removable chip below the bar, with one „Filter zurücksetzen“ for all.
 *
 * Counter-checks:
 *   A  toggleFilter() without the .filter-more branch → red “the button opens the labelled panel”
 *   B  loadPartsData() without showPartsChips() → red “an active colour shows as a chip …” (no chip, no number)
 *   C  clearPartsFilter() without the change event → red “the chip's × removes the filter …” (no new request)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab } = require('../helpers/ui');

/** @param {{ url: string }[]} calls @param {string} path */
const callsTo = (calls, path) =>
  calls
    .filter(c => new URL(c.url, 'http://x').pathname === `/api${path}`)
    .map(c => new URL(c.url, 'http://x').searchParams);
const FIXTURES = {
  '/v2/parts': {
    success: true,
    parts: [{ part_number: '3001', part_name: 'Brick 2 x 4', color_id: 5, color_name: 'Red', total_quantity: 1 }],
    total: 1,
    page: 1,
    page_size: 100,
  },
  '/v2/parts/colors': { success: true, colors: [{ color_name: 'Red', unique_parts: 1, total_quantity: 1 }] },
  '/v2/parts/categories': {
    success: true,
    categories: [{ category_name: 'Bricks', label: 'Bricks', unique_parts: 1, total_quantity: 1 }],
  },
};

test('the button opens the labelled panel with colour and category', async () => {
  const { w, d, waitFor } = await openUi(FIXTURES);
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => [...d.querySelectorAll('#parts-color option')].some(o => o.value === 'Red')));
    const panel = d.getElementById('parts-filter-more');
    assert.equal(panel.hidden, true, 'closed at first');
    const button = d.querySelector('.parts-filter-bar .filter-button');
    button.click();
    assert.equal(panel.hidden, false);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    const labels = [...panel.querySelectorAll('label')].map(l => [l.htmlFor, l.textContent.trim()]);
    assert.deepEqual(labels.slice(0, 2), [
      ['parts-color', 'Farbe'],
      ['parts-cat', 'Kategorie'],
    ]);
  } finally {
    w.close();
  }
});

test("an active colour shows as a chip with the number on the button; the chip's × removes the filter", async () => {
  const { w, d, waitFor, calls } = await openUi(FIXTURES);
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => [...d.querySelectorAll('#parts-color option')].some(o => o.value === 'Red')));
    const color = d.getElementById('parts-color');
    color.value = 'Red';
    color.dispatchEvent(new w.Event('change', { bubbles: true }));
    const chips = d.getElementById('parts-filter-chips');
    assert.ok(await waitFor(() => !chips.hidden));
    const chip = chips.querySelector('.filter-chip');
    assert.match(chip.textContent, /^Farbe: Rot/);
    assert.equal(d.getElementById('parts-filter-number').textContent, '1');
    assert.ok(chips.querySelector('[data-click="resetFilter"]'), 'one reset for all');
    const before = callsTo(calls, '/v2/parts').length;
    chip.click();
    assert.ok(await waitFor(() => callsTo(calls, '/v2/parts').length > before));
    assert.equal(callsTo(calls, '/v2/parts').at(-1)?.get('color'), null);
    assert.ok(await waitFor(() => chips.hidden));
    assert.equal(d.getElementById('parts-filter-number').hidden, true);
  } finally {
    w.close();
  }
});
