/**
 * What the catalog maintenance (src/catalog/pieces/catalogMaintenance.ts) writes where: typed-in
 * details into the account's own tables, verified ones into the shared catalog, merged rows for
 * whole sets, and how a catalog row is read back. The writer records table and values.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  rememberPart() writes typed-in details into the shared catalog → red “typed-in details …”
 *   B  rememberSetPartRows() adds a spare part to the regular quantity → red “a set’s parts …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const cm = dist('src/catalog/pieces/catalogMaintenance.js');
const { NO_COLOR } = dist('src/contract/input.js');

/** A writer that records the target table and the values of each statement. */
function recorder() {
  /** @type {[string, unknown[]][]} */
  const rows = [];
  return {
    rows,
    run: async (/** @type {string} */ sql, /** @type {unknown[]} */ params = []) => {
      rows.push([/INSERT INTO (\w+)/.exec(sql)?.[1] ?? '?', params]);
    },
  };
}
const k = { db: recorder() };

test('typed-in details go to the account, without images from foreign hosts', async () => {
  const w = recorder();
  await cm.rememberPart(k, '3001', 'Brick', 'Bricks', w, 7);
  await cm.rememberPartColor(k, '3001', 5, 'Red', 'C91A09', 'https://evil.example/x.png', '/local.jpg', w, 7);
  await cm.rememberPartColor(k, '3001', null, '', '', 'https://cdn.rebrickable.com/x.png', null, w, 7);
  await cm.rememberMinifig(k, 'fig-1', 'Pilot', 'https://evil.example/f.png', null, w, 7);
  await cm.rememberMinifig(k, 'fig-2', '', 'https://images.brickset.com/f.png', null, w, 7);
  assert.deepEqual(w.rows, [
    ['part_custom', [7, '3001', 'Brick', 'Bricks']],
    ['part_color_custom', [7, '3001', 5, 'Red', 'C91A09', null]],
    ['part_color_custom', [7, '3001', NO_COLOR, null, null, 'https://cdn.rebrickable.com/x.png']],
    ['minifig_custom', [7, 'fig-1', 'Pilot', null]],
    ['minifig_custom', [7, 'fig-2', null, 'https://images.brickset.com/f.png']],
  ]);
});

test('verified details go to the shared catalog; Unknown is no category; empty keys write nothing', async () => {
  const w = recorder();
  await cm.rememberPart(k, '3001', '', 'Unknown', w);
  await cm.rememberPartColor(k, '3001', 5, 'Red', null, 'https://any.example/x.png', '/img.jpg', w);
  await cm.rememberPartColor(k, '3002', undefined, null, null, null, undefined, w);
  await cm.rememberMinifig(k, 'fig-1', 'Pilot', null, '/f.jpg', w);
  await cm.rememberMinifig(k, 'fig-2', null, undefined, undefined, w);
  await cm.rememberSetPart(k, '10294-1', '3001', '5', 0, true, w);
  await cm.setPartImageLocal(k, '3001', 5, '/p.jpg', w);
  await cm.rememberMinifigImageAddress(k, 'fig-1', 'https://x/y.png', w);
  await cm.setMinifigImageLocal(k, 'fig-1', '/m.jpg', w);
  for (const empty of [
    cm.rememberPart(k, '', 'x', null, w),
    cm.rememberPartColor(k, '', 1, null, null, null, null, w),
    cm.rememberMinifig(k, '', null, null, null, w),
    cm.rememberSetPart(k, '', '3001', 1, 1, false, w),
    cm.rememberSetPart(k, '1-1', '', 1, 1, false, w),
    cm.setPartImageLocal(k, '3001', 1, '', w),
    cm.rememberMinifigImageAddress(k, 'fig', '', w),
    cm.setMinifigImageLocal(k, '', '/x', w),
    cm.rememberSetPartQuantities(k, [{ setNumber: '', partNumber: '1', colorId: 1, quantity: 1 }], w),
    cm.rememberSetPartRows(k, '1-1', [], w),
    cm.rememberMinifigs(k, [{ figNumber: '', figName: null, imageUrl: null }], w),
    cm.rememberSetMinifigs(k, '', [{ figNumber: 'fig' }], w),
  ])
    await empty;
  assert.deepEqual(w.rows, [
    ['part_catalog', ['3001', null, null]],
    ['part_color_catalog', ['3001', 5, 'Red', null, 'https://any.example/x.png', '/img.jpg']],
    ['part_color_catalog', ['3002', NO_COLOR, null, null, null, null]],
    ['minifigs_catalog', ['fig-1', 'Pilot', null, '/f.jpg']],
    ['minifigs_catalog', ['fig-2', null, null, null]],
    ['set_parts', ['10294-1', '3001', 5, 1, true]],
    ['part_color_catalog', ['3001', 5, '/p.jpg']],
    ['minifigs_catalog', ['fig-1', 'https://x/y.png']],
    ['minifigs_catalog', ['fig-1', '/m.jpg']],
  ]);
});

test('a set’s parts are merged per key: quantities add up, a spare part never joins a regular one', async () => {
  const w = recorder();
  /** @param {Record<string, unknown>} r @returns {any} */
  const row = r => ({
    partNumber: '3001',
    partName: 'Brick',
    category: 'Unknown',
    colorId: 5,
    colorName: '',
    colorHex: 'C91A09',
    imageUrl: '',
    imageLocal: null,
    quantity: 2,
    isSpare: false,
    ...r,
  });
  await cm.rememberSetPartRows(
    k,
    '10294-1',
    [
      row({}),
      row({ quantity: 3 }),
      row({ isSpare: true, quantity: 1 }),
      row({ colorId: 6, isSpare: true, quantity: 1 }),
      row({ colorId: 6, quantity: 0 }),
      row({ partNumber: '3002', partName: '', category: 'Plates' }),
    ],
    w,
  );
  assert.deepEqual(w.rows, [
    [
      'part_catalog',
      [
        ['3001', '3002'],
        ['Brick', null],
        [null, 'Plates'],
      ],
    ],
    [
      'part_color_catalog',
      [
        ['3001', '3001', '3002'],
        [5, 6, 5],
        [null, null, null],
        ['C91A09', 'C91A09', 'C91A09'],
        [null, null, null],
        [null, null, null],
      ],
    ],
    ['set_parts', ['10294-1', ['3001', '3001', '3002'], [5, 6, 5], [5, 1, 2], [false, false, false]]],
  ]);
  const q = recorder();
  await cm.rememberSetPartQuantities(
    k,
    [
      { setNumber: '1-1', partNumber: '3001', colorId: 5, quantity: 2 },
      { setNumber: '1-1', partNumber: '3001', colorId: 5, quantity: 9 },
      { setNumber: '1-1', partNumber: '3002', colorId: null, quantity: 0 },
    ],
    q,
  );
  assert.deepEqual(q.rows, [
    [
      'set_parts',
      [
        ['1-1', '1-1'],
        ['3001', '3002'],
        [5, NO_COLOR],
        [2, 1],
      ],
    ],
  ]);
  const f = recorder();
  await cm.rememberMinifigs(
    k,
    [
      { figNumber: 'fig-1', figName: 'Pilot', imageUrl: '' },
      { figNumber: 'fig-1', figName: 'Other', imageUrl: 'https://x' },
    ],
    f,
  );
  await cm.rememberSetMinifigs(
    k,
    '1-1',
    [
      { figNumber: 'fig-1', quantity: 0 },
      { figNumber: 'fig-2', quantity: 3 },
    ],
    f,
  );
  assert.deepEqual(f.rows, [
    ['minifigs_catalog', [['fig-1'], ['Pilot'], [null]]],
    ['set_minifigs', ['1-1', ['fig-1', 'fig-2'], [1, 3]]],
  ]);
});

test('a catalog row read back: colour image before generic one, only https addresses', async () => {
  /** @type {Record<string, any>} */
  const parts = {
    color: {
      name: 'Brick',
      category: 'Bricks',
      color_url: 'https://cdn/c.png',
      color_file: '/c.jpg',
      image_generic: 'https://cdn/g.png',
    },
    local: { name: null, category: null, color_url: 'http://cdn/c.png', color_file: null, image_generic: null },
    generic: { name: 'Plate', image_generic: 'https://cdn/g.png' },
  };
  const ctx = {
    catalogMaster: {
      partFromCatalog: async (/** @type {string} */ n) => parts[n] ?? null,
      minifigFromCatalog: async (/** @type {string} */ n) =>
        n === 'fig-1'
          ? { fig_name: 'Pilot', image_url: 'https://cdn/f.png' }
          : n === 'fig-2'
            ? { image_local: '/f.jpg', image_url: 'ftp://x' }
            : null,
    },
  };
  assert.deepEqual(await cm.catalogPart(ctx, 'color', 5), {
    name: 'Brick',
    category: 'Bricks',
    image: 'https://cdn/c.png',
    hasImage: true,
    imageSource: 'color',
    imageFile: '/c.jpg',
  });
  assert.deepEqual(await cm.catalogPart(ctx, 'local', 5), {
    name: null,
    category: null,
    image: null,
    hasImage: true,
    imageSource: 'color',
    imageFile: null,
  });
  assert.deepEqual(
    [(await cm.catalogPart(ctx, 'generic', null))?.imageSource, (await cm.catalogPart(ctx, 'generic', null))?.image],
    ['generic', 'https://cdn/g.png'],
  );
  assert.deepEqual(await cm.catalogPart(ctx, 'generic', 5), {
    name: 'Plate',
    category: null,
    image: null,
    hasImage: false,
    imageSource: null,
    imageFile: null,
  });
  assert.equal(await cm.catalogPart(ctx, 'missing', 5), null);
  assert.equal(await cm.catalogPart(ctx, '', 5), null);
  assert.deepEqual(await cm.catalogMinifig(ctx, 'fig-1'), {
    name: 'Pilot',
    image: 'https://cdn/f.png',
    hasImage: true,
  });
  assert.deepEqual(await cm.catalogMinifig(ctx, 'fig-2'), { name: null, image: null, hasImage: true });
  assert.equal(await cm.catalogMinifig(ctx, 'fig-3'), null);
  assert.equal(await cm.catalogMinifig(ctx, ''), null);
});
