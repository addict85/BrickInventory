/**
 * The BrickLink export of the build list, on the real bundle in jsdom: what is still missing (demand
 * minus “have”) goes into the wanted list XML in BrickLink colors, a figure is resolved into its
 * parts and identical parts add up, and a part without a known BrickLink color stays out and is
 * named instead of guessed.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  in missingParts() (build-list-export.js) `need - have` replaced by `need` → red: “only what is
 *      missing goes out”
 *   B  in resolveMinifigs() the figure always added whole (addMinifigParts skipped) → red: “a figure
 *      goes out as its parts, added up”
 *   C  the filter of parts without a BrickLink color removed → red: “a part without a BrickLink color
 *      stays out and is named”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

/** @param {string} number @param {number} colorId @param {string} colorName @param {number} qty */
const part = (number, colorId, colorName, qty) => ({
  part_number: number,
  part_name: `Part ${number}`,
  color_id: colorId,
  color_name: colorName,
  color_hex: 'C91A09',
  total_quantity: qty,
});
const ANSWERS = {
  '/v2/sets/info/10294-1': { success: true, name: 'Titanic', in_catalog: true },
  '/v2/sets/10294-1/parts-list': {
    success: true,
    parts: [part('3001', 4, 'Red', 6), part('3023', 99, 'Mystery', 2)],
  },
  '/v2/sets/10294-1/minifigs-list': {
    success: true,
    figs: [{ fig_number: 'fig-000001', fig_name: 'Captain', quantity: 1 }],
  },
  '/v2/minifigs/fig-000001/parts': {
    success: true,
    parts: [
      { part_number: '3001', color_id: 4, quantity: 1 },
      { part_number: '973', bl_part_number: '973c00', color_id: 4, bl_color_id: 5, quantity: 1 },
    ],
  },
  '/v2/parts/bl-color-map': { success: true, map: { 4: 5 } },
};

/** ITEM entries of a wanted list XML as `type part color qty`. @param {string} xml */
const items = xml =>
  [...xml.matchAll(/<ITEM>([\s\S]*?)<\/ITEM>/g)]
    .map(m => {
      const tag = (/** @type {string} */ n) => new RegExp(`<${n}>([^<]*)</${n}>`).exec(m[1] ?? '')?.[1] ?? '';
      return `${tag('ITEMTYPE')} ${tag('ITEMID')} ${tag('COLOR')} ${tag('MINQTY')}`;
    })
    .sort();

test('BrickLink export of the build list', async t => {
  const { w, d } = await openUi(ANSWERS);
  t.after(() => w.close());
  /** @type {Blob[]} */
  const blobs = [];
  w.URL.createObjectURL = (/** @type {Blob} */ b) => {
    blobs.push(b);
    return 'blob:export';
  };
  w.URL.revokeObjectURL = () => {};
  w.open = () => ({});
  await switchTab(w, 'partslist');
  d.getElementById('pl-setnr').value = '10294';
  d.getElementById('btn-pl-add').click();
  assert.ok(await waitFor(() => d.querySelectorAll('#pl-result .pl-have-input').length === 3), 'list created');
  // One red brick is already there: five are missing.
  const have = d.querySelector('#pl-result .pl-have-input[data-part="3001"]');
  have.value = '1';
  d.getElementById('btn-pl-bl').click();
  assert.ok(await waitFor(() => blobs.length === 1), 'no XML delivered');
  const xml = await blobs[0].text();

  await t.test('only what is missing goes out', () => {
    // Five red bricks missing in the set, one more for the figure.
    assert.ok(items(xml).includes('P 3001 5 6'), xml);
  });
  await t.test('a figure goes out as its parts, added up', () => {
    assert.deepEqual(items(xml), ['P 3001 5 6', 'P 973c00 5 1']);
  });
  await t.test('a part without a BrickLink color stays out and is named', async () => {
    assert.ok(!xml.includes('3023'), 'guessed a color');
    assert.ok(
      await waitFor(() =>
        [...d.querySelectorAll('#toasts .toast.error')].some(e => /3023 \(Mystery\)/.test(e.textContent)),
      ),
      'not named',
    );
  });
});
