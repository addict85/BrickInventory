/**
 * Filling a set's parts list from the Rebrickable API (src/catalogSync/partsEnrichment.ts): names,
 * colors, images and BrickLink numbers of the parts, the minifigs of the set, and the parts of those
 * minifigs. Rebrickable is replaced (testSources rebrickableRaw); every call is recorded.
 *
 * Counter-checks (08.12.2026), each alone in partsEnrichment.ts:
 *   A  the filter of parts already in the catalog and looked up removed (`missing` = all parts)
 *      → red: “a second run asks Rebrickable nothing”
 *   B  in fetchApiParts() `url = data.next || null` replaced by `null` → red: “the parts list gets names, colors, images and BrickLink numbers, over several pages” (the part of page 2 has no name)
 *   C  in apiGet() the 429 branch returns null instead of waiting → red: “a 429 is waited out …”
 *   D  in enrichSetMinifigs() the known numbers not filtered (needsBl = all) → red: “the parts of the minifigs are stored under the figure; only unknown numbers are looked up”
 *   E  in rememberPartsOfSets() the key `p.color_id ?? NO_COLOR` back to `p.color_id` → red: “the parts
 *      list …” (the colorless part of the CSV finds no Rebrickable row and stays without a name)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testSources, testServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const { NO_COLOR } = _req('src/contract/input.js');

const SET = '99902-1';
// Like Rebrickable's figure numbers: digits at the end, so the catalog adds no version.
const FIG = 'fig-990001';

/** Rebrickable as the test wants it: per URL pattern a response; every call lands in `calls`. */
function rebrickable(t, routes) {
  const calls = [];
  testSources(t, {
    getRbKey: async () => 'test-key',
    rebrickableRaw: async url => {
      calls.push(url);
      for (const [pattern, answer] of routes) {
        if (pattern.test(url)) {
          const r = typeof answer === 'function' ? answer(url) : answer;
          return { status: r.status ?? 200, body: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) };
        }
      }
      return { status: 404, body: '{}' };
    },
  });
  return calls;
}

const partOf = (num, name, color, o = {}) => ({
  part: { part_num: num, name, part_img_url: o.img ?? null, external_ids: o.bl ? { BrickLink: [o.bl] } : {} },
  color,
  quantity: o.quantity ?? 1,
});
const RED = { id: 99201, name: 'Testrot', rgb: 'C91A09' };

async function seed() {
  await db.run(`DELETE FROM set_parts WHERE set_number IN ($1, $2)`, [SET, FIG]);
  await db.run(`DELETE FROM set_minifigs WHERE set_number = $1`, [SET]);
  await db.run(`DELETE FROM bl_mapping WHERE rb_id LIKE 'pe-%'`);
  await db.run(`DELETE FROM part_color_catalog WHERE part_number LIKE 'pe-%'`);
  await db.run(`DELETE FROM part_catalog WHERE part_number LIKE 'pe-%'`);
  await db.run(`DELETE FROM minifigs_catalog WHERE fig_number = $1`, [FIG]);
  await db.run(`DELETE FROM rb_inventory_parts WHERE inventory_id IN (99902, 99903)`);
  await db.run(`DELETE FROM rb_inventories WHERE id IN (99902, 99903)`);
  await db.run(`DELETE FROM rb_sets WHERE set_num IN ($1, $2)`, [SET, FIG]);
  await db.run(`INSERT INTO rb_sets (set_num, name) VALUES ($1, 'Enrichment set'), ($2, 'Enrichment figure')`, [
    SET,
    FIG,
  ]);
  await db.run(`INSERT INTO rb_inventories (id, set_num, version) VALUES (99902, $1, 1), (99903, $2, 1)`, [SET, FIG]);
  await db.run(`INSERT INTO rb_inventory_parts (inventory_id, part_num, color_id, quantity, is_spare) VALUES
    (99902, 'pe-a', 99201, 2, false), (99902, 'pe-b', NULL, 1, false), (99902, 'pe-spare', 99201, 1, true),
    (99903, 'pe-head', 99201, 1, false), (99903, 'pe-a', 99201, 1, false)`);
}

test('parts enrichment from Rebrickable', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  await seed();
  const d = testServices();

  await t.test('without an API key nothing is asked and nothing written', async t2 => {
    const calls = rebrickable(t2, []);
    testSources(t2, { getRbKey: async () => null });
    await d.catalogSync.enrichSetParts(SET);
    assert.deepEqual(calls, []);
    assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM set_parts WHERE set_number = $1', [SET])).n, 0);
  });

  await t.test('the parts list gets names, colors, images and BrickLink numbers, over several pages', async t2 => {
    const calls = rebrickable(t2, [
      [
        /sets\/99902-1\/parts\/\?page_size/,
        {
          body: {
            results: [partOf('pe-a', 'Brick A', RED, { img: 'https://cdn.rebrickable.com/pe-a.png', quantity: 2 })],
            next: 'https://rebrickable.com/api/v3/lego/sets/99902-1/parts/?page=2',
          },
        },
      ],
      [
        /sets\/99902-1\/parts\/\?page=2/,
        { body: { results: [partOf('pe-b', 'Brick B', { id: NO_COLOR, name: '[No Color]', rgb: '05131D' })] } },
      ],
      [
        /parts\/\?part_nums=/,
        { body: { results: [{ part_num: 'pe-a', external_ids: { BrickLink: ['bl-a'] } }, { part_num: 'pe-b' }] } },
      ],
      [
        /sets\/99902-1\/minifigs/,
        { body: { results: [{ set_num: FIG, set_name: 'Enrichment figure', quantity: 1, set_img_url: null }] } },
      ],
    ]);
    await d.catalogSync.enrichSetParts('99902');
    const rows = await db.all(
      `SELECT part_number, color_id, quantity, part_name, color_name, image_url FROM set_parts_catalog
        WHERE set_number = $1 ORDER BY part_number`,
      [SET],
    );
    assert.deepEqual(rows, [
      {
        part_number: 'pe-a',
        color_id: 99201,
        quantity: 2,
        part_name: 'Brick A',
        color_name: 'Testrot',
        image_url: 'https://cdn.rebrickable.com/pe-a.png',
      },
      {
        part_number: 'pe-b',
        color_id: NO_COLOR,
        quantity: 1,
        part_name: 'Brick B',
        color_name: '[No Color]',
        image_url: null,
      },
    ]);
    const mapped = await db.all(`SELECT rb_id, bl_id FROM bl_mapping WHERE rb_id LIKE 'pe-%' ORDER BY rb_id`);
    assert.deepEqual(mapped, [{ rb_id: 'pe-a', bl_id: 'bl-a' }], 'only a found BrickLink number is remembered');
    const figs = await db.all('SELECT fig_number, quantity FROM set_minifigs WHERE set_number = $1', [SET]);
    assert.deepEqual(figs, [{ fig_number: FIG, quantity: 1 }]);
    assert.equal(calls.filter(u => /sets\/99902-1\/parts/.test(u)).length, 2, 'both pages');
  });

  await t.test('a second run asks Rebrickable nothing for looked-up parts', async t2 => {
    // pe-b was looked up without a differing number: that is noted as an empty row.
    await db.run(`INSERT INTO bl_mapping (type, rb_id, bl_id) VALUES ('part', 'pe-b', NULL)`);
    const calls = rebrickable(t2, []);
    await d.catalogSync.enrichSetParts(SET);
    assert.deepEqual(calls, []);
  });

  await t.test('a 429 is waited out and asked again', async t2 => {
    await db.run(`DELETE FROM bl_mapping WHERE rb_id = 'pe-b'`);
    let first = true;
    const calls = rebrickable(t2, [
      [
        /sets\/99902-1\/parts\//,
        () => {
          if (!first) return { body: { results: [] } };
          first = false;
          return { status: 429, body: { detail: 'Request was throttled. Expected available in 1 second.' } };
        },
      ],
      [/parts\/\?part_nums=/, { body: { results: [] } }],
    ]);
    await d.catalogSync.enrichSetParts(SET);
    assert.equal(calls.filter(u => /sets\/99902-1\/parts/.test(u)).length, 2, 'once refused, once answered');
  });

  await t.test(
    'the parts of the minifigs are stored under the figure; only unknown numbers are looked up',
    async t2 => {
      const calls = rebrickable(t2, [
        [
          /parts\/\?part_nums=/,
          { body: { results: [{ part_num: 'pe-head', external_ids: { BrickLink: ['3626'] } }] } },
        ],
      ]);
      await d.catalogSync.enrichSetMinifigs(SET);
      const looked = calls.filter(u => /part_nums=/.test(u));
      assert.equal(looked.length, 1);
      assert.match(looked[0], /part_nums=pe-head(&|$)/, 'pe-a has a BrickLink number already');
      const rows = await db.all(
        'SELECT part_number, color_id, quantity FROM set_parts WHERE set_number = $1 ORDER BY part_number',
        [FIG],
      );
      assert.deepEqual(rows, [
        { part_number: 'pe-a', color_id: 99201, quantity: 1 },
        { part_number: 'pe-head', color_id: 99201, quantity: 1 },
      ]);
      assert.equal((await db.get(`SELECT bl_id FROM bl_mapping WHERE rb_id = 'pe-head'`)).bl_id, '3626');
    },
  );
});
