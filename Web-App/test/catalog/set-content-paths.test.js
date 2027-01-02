/**
 * The parts and figure lists of a set and its master data per account (src/sets/content.ts) with
 * a recorded context: inventory and catalog rows in memory, Rebrickable as answers per number.
 *
 * Counter-checks (19.12.2026, each alone, then reverted):
 *   A  setInfoForAccount() shows a foreign capture row → red “master data …” (in_catalog true)
 *   B  partsFromRebrickable() without the retry under the bare number → red “parts from Rebrickable …”
 *      and “a disrupted Rebrickable …”
 *   C  partListForSet() without the stored parts when Rebrickable is disrupted → red “a disrupted Rebrickable:
 *      the stored parts …”
 *   D  (02.01.2027) partListForSet() without the code of a missing key → red “a disrupted Rebrickable says so …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require('../helpers/sources').buildAndRequire();
const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
const content = dist('src/sets/content.js');
const { IMG_PROXY_PATH } = dist('src/images/images.js');

/** @param {Record<string, any>} o */
function context(o = {}) {
  /** @type {any[]} */
  const queued = [];
  /** @type {string[]} */
  const enriched = [];
  /** @type {any[]} */
  const remembered = [];
  let catalogReads = 0;
  const answer = (/** @type {any} */ a) => (a instanceof Error ? Promise.reject(a) : Promise.resolve(a));
  return {
    queued,
    enriched,
    remembered,
    db: {
      get: async (/** @type {string} */ sql, /** @type {any[]} */ p) => {
        if (sql.includes('set_aliases')) return o.aliases?.[p[0]] ? { set_number: o.aliases[p[0]] } : undefined;
        if (sql.includes('AS captured')) return o.master?.[p[0]];
        throw new Error(`unexpected ${sql.slice(0, 40)}`);
      },
      all: async (/** @type {string} */ sql) => {
        if (sql.includes('set_parts_catalog'))
          return (catalogReads++ === 0 ? o.catalog : (o.catalogAfter ?? o.catalog)) ?? [];
        if (sql.includes("LIKE 'fig-%'")) return o.invFigs ?? [];
        if (sql.includes('ip.is_spare')) return o.invParts ?? [];
        throw new Error(`unexpected ${sql.slice(0, 40)}`);
      },
    },
    images: { setNumberInScope: async () => o.inScope ?? false },
    catalog: {
      newestInventory: async () => o.inventory ?? null,
      allSetParts: async (/** @type {string} */ n) => answer(o.rbParts?.[n] ?? null),
    },
    catalogSync: {
      enrichSetParts: async (/** @type {string} */ sn) => {
        enriched.push(sn);
      },
      minifigsFromCatalog: async () => o.catalogFigs ?? [],
    },
    jobQueue: {
      enqueue: async (/** @type {string} */ kind, /** @type {any} */ payload) => {
        queued.push([kind, payload.set_number]);
      },
    },
    externalSources: {
      sources: {
        getRbKey: async () => o.key ?? 'key',
        getSetMinifigs: async (/** @type {string} */ n) => answer(o.rbFigs?.[n] ?? null),
        getMinifigInfo: async (/** @type {string} */ n) => answer(o.figInfo?.[n] ?? null),
      },
    },
    catalogPieces: {
      rememberMinifigs: async (/** @type {any} */ f) => {
        remembered.push(['figs', f]);
      },
      rememberSetMinifigs: async (/** @type {string} */ n, /** @type {any} */ f) => {
        remembered.push(['set', n, f]);
      },
    },
  };
}

test('master data per account: an alias is followed, a foreign capture row stays hidden', async () => {
  /** @type {any} */
  const row = { name: '', year: 2021, theme: 'Icons', pieces: 9090, minifigs: 0, image_url: null, image_local: null };
  const k = context({
    aliases: { '5010881-1': '10294-1' },
    master: {
      '10294-1': { ...row, placeholder: false, captured: false },
      '2-1': { ...row, name: 'Mine', placeholder: false, captured: true },
    },
  });
  assert.deepEqual(await content.setInfoForAccount(k, 1, '5010881'), {
    set_number: '10294-1',
    ...row,
    name: '10294-1',
    in_catalog: true,
  });
  assert.deepEqual(await content.setInfoForAccount(k, 1, '2-1'), { set_number: '2-1', name: '2-1', in_catalog: false });
  assert.deepEqual(await content.setInfoForAccount(k, 1, '3'), { set_number: '3-1', name: '3-1', in_catalog: false });
  const mine = context({
    master: { '2-1': { ...row, name: 'Mine', placeholder: false, captured: true } },
    inScope: true,
  });
  assert.equal((await content.setInfoForAccount(mine, 1, '2-1')).name, 'Mine');
  assert.equal(await content.setInfo(context(), '4-1'), null);
});

test('parts from the inventory: catalog details win, mould variants stay apart, quantities add up', async () => {
  const k = context({
    inventory: 7,
    invParts: [
      {
        part_number: '3001',
        bl_part_number: '3001',
        color_id: 5,
        total_quantity: '2',
        is_spare: false,
        part_name: 'Brick',
        color_name: 'Red',
        color_hex: 'C91A09',
        rb_image_url: null,
        bl_color_id: 5,
      },
      {
        part_number: '3001',
        bl_part_number: '3001',
        color_id: 5,
        total_quantity: 3,
        is_spare: false,
        part_name: 'Brick',
      },
      {
        part_number: '3001b',
        bl_part_number: '3001',
        color_id: 5,
        total_quantity: null,
        is_spare: 't',
        part_name: '',
        color_name: '',
        rb_image_url: 'https://x/rb.png',
      },
    ],
    catalog: [
      {
        part_number: '3001',
        color_id: 5,
        bl_part_number: '3001x',
        part_name: 'Brick 2 x 4',
        color_name: null,
        color_hex: null,
        image_url: 'https://cdn.rebrickable.com/p.png',
        image_local: null,
      },
    ],
    catalogAfter: [
      {
        part_number: '3001',
        color_id: 5,
        bl_part_number: '3001x',
        part_name: 'Brick 2 x 4',
        image_url: 'https://cdn.rebrickable.com/p.png',
      },
      { part_number: '3001b', color_id: 5, image_local: '/images/parts/3001b.jpg' },
    ],
  });
  const r = await content.partListWithEnrichment(k, '10294');
  assert.deepEqual([r.source, r.total, r.page_size], ['db', 2, 2]);
  assert.deepEqual(r.parts[0], {
    part_number: '3001',
    bl_part_number: '3001x',
    part_name: 'Brick 2 x 4',
    color_id: 5,
    bl_color_id: 5,
    color_name: 'Red',
    color_hex: 'C91A09',
    image_url: `${IMG_PROXY_PATH}?url=${encodeURIComponent('https://cdn.rebrickable.com/p.png')}`,
    total_quantity: 5,
    is_spare: false,
  });
  assert.deepEqual(
    [
      r.parts[1].part_name,
      r.parts[1].color_name,
      r.parts[1].image_url,
      r.parts[1].total_quantity,
      r.parts[1].is_spare,
      r.parts[1].bl_color_id,
    ],
    ['3001b', '', '/images/parts/3001b.jpg', 0, true, null],
  );
  assert.deepEqual(k.enriched, ['10294']);
  assert.deepEqual(k.queued, [['images', '10294']]);
});

test('parts from Rebrickable, under the bare number when the versioned one is empty', async () => {
  const k = context({
    rbParts: {
      '75192-1': null,
      75192: [
        {
          part: { part_num: '3001', name: null, part_img_url: null, external_ids: { BrickLink: ['3001'] } },
          color: { id: 0, name: null, rgb: '' },
          quantity: 4,
        },
        {
          part: { part_num: '3002', name: 'Plate', part_img_url: 'https://img/p.png', external_ids: null },
          color: { id: 1, name: 'Blue', rgb: '0055BF' },
          quantity: 1,
          is_spare: true,
        },
      ],
    },
  });
  const r = await content.partListWithEnrichment(k, '75192-1');
  assert.equal(r.source, 'api');
  assert.deepEqual(
    r.parts.map((/** @type {any} */ p) => [
      p.part_number,
      p.bl_part_number,
      p.part_name,
      p.color_name,
      p.color_hex,
      p.image_url,
      p.is_spare,
    ]),
    [
      ['3001', '3001', '3001', '', null, null, false],
      ['3002', '3002', 'Plate', 'Blue', '0055BF', 'https://img/p.png', true],
    ],
  );
});

test('a disrupted Rebrickable says so; a set without parts says not found', async () => {
  const down = context({ rbParts: { '1-1': null, 1: new Error('quota') } });
  const d = await content.partListWithEnrichment(down, '1-1');
  assert.deepEqual([d.source, d.parts, d.total], ['quelle_gestoert', [], 0]);
  assert.ok(d.error);
  assert.equal(d.code, undefined, 'with a key it is the source, not the key');
  const noKey = await content.partListWithEnrichment(context({ rbParts: { 1: new Error('no key') }, key: '' }), '1-1');
  assert.equal(noKey.code, 'rebrickable_key_missing');
  const none = await content.partListWithEnrichment(context({ rbParts: { '1-1': [], 1: [] } }), '1-1');
  assert.deepEqual([none.source, none.parts], ['not_found', []]);
});

test('a disrupted Rebrickable: the stored parts of an imported set stand in, without its spares', async () => {
  /** @returns {Record<string, unknown>} */
  const row = (/** @type {string} */ nr, /** @type {number} */ quantity, spare = false) => ({
    part_number: nr,
    bl_part_number: nr,
    part_name: `Brick ${nr}`,
    color_id: 4,
    color_name: 'Red',
    color_hex: 'C91A09',
    image_url: null,
    image_local: null,
    total_quantity: quantity,
    is_spare: spare,
  });
  const d = await content.partListWithEnrichment(
    context({ rbParts: { 1: new Error('quota') }, catalog: [row('3001', 6), row('3002', 1, true)] }),
    '1-1',
  );
  assert.deepEqual(
    d.parts.map((/** @type {any} */ t) => [t.part_number, t.part_name, t.total_quantity]),
    [['3001', 'Brick 3001', 6]],
  );
  assert.deepEqual([d.source, d.error, d.total], ['db', undefined, 1]);
});

test('figures: the catalog first, then the inventory, then Rebrickable; fetched ones are stored', async () => {
  const fromCatalog = await content.minifigListForSet(
    context({
      catalogFigs: [
        { fig_number: 'fig-1', fig_name: null, quantity: null, image_url: 'https://cdn.rebrickable.com/f.png' },
      ],
    }),
    '1-1',
  );
  assert.deepEqual(
    [fromCatalog.source, fromCatalog.figs[0].fig_name, fromCatalog.figs[0].quantity, fromCatalog.figs[0].conditions],
    ['catalog', 'fig-1', 1, []],
  );
  const inv = await content.minifigListForSet(
    context({ inventory: 3, invFigs: [{ fig_number: 'fig-2', fig_name: 'Pilot', quantity: 2, image_url: null }] }),
    '2-1',
  );
  assert.deepEqual([inv.source, inv.figs[0].total_quantity, inv.figs[0].image_url], ['csv_cache', 2, null]);

  const k = context({
    rbFigs: {
      '3-1': null,
      3: [
        { fig_number: 'fig-3', fig_name: 'A', quantity: 1, image_url: null },
        { fig_number: 'fig-4', fig_name: 'B', quantity: 1, image_url: 'https://own/b.png' },
      ],
    },
    figInfo: { 'fig-3': { image_url: 'https://info/a.png' } },
  });
  const rb = await content.minifigListForSet(k, '3-1');
  assert.deepEqual(
    rb.figs.map((/** @type {any} */ f) => f.fig_number),
    ['fig-3', 'fig-4'],
  );
  // Stored beside the answer: the test waits for both writes, however busy the machine is.
  for (let i = 0; i < 400 && k.remembered.length < 2; i++) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(k.remembered, [
    [
      'figs',
      [
        { figNumber: 'fig-3', figName: 'A', imageUrl: 'https://info/a.png' },
        { figNumber: 'fig-4', figName: 'B', imageUrl: 'https://own/b.png' },
      ],
    ],
    [
      'set',
      '3-1',
      [
        { figNumber: 'fig-3', quantity: 1 },
        { figNumber: 'fig-4', quantity: 1 },
      ],
    ],
  ]);
  const down = await content.minifigListForSet(context({ rbFigs: { '4-1': null, 4: new Error('down') } }), '4-1');
  assert.equal(down.source, 'quelle_gestoert');
  assert.deepEqual(await content.minifigListForSet(context(), '5-1'), { figs: [], source: 'not_found' });
});
