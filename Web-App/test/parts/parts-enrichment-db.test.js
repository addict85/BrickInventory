/**
 * Filling a set's parts list from the Rebrickable API (src/catalogSync/partsEnrichment.ts): names,
 * colors, images and BrickLink numbers of the parts, the minifigs of the set, and the parts of those
 * minifigs. Rebrickable is replaced by its typed methods (testSources setParts, partsByNumbers,
 * setMinifigs); every call is recorded. Throttle and retry are the client's (clients-rebrickable.test.js).
 *
 * Counter-checks, each alone in partsEnrichment.ts:
 *   A  the filter of parts already in the catalog and looked up removed (`missing` = all parts)
 *      → red: “a second run asks Rebrickable nothing”
 *   B  in fetchApiParts() only the first part of setParts() taken → red: “the parts list gets names, colors,
 *      images and BrickLink numbers” (pe-b has no name)
 *   D  in enrichSetMinifigs() the known numbers not filtered (needsBl = all) → red: “the parts of the minifigs are stored under the figure; only unknown numbers are looked up”
 *   E  in rememberPartsForSet() the key `p.color_id ?? NO_COLOR` back to `p.color_id` → red: “the parts
 *      list …” (the colorless part of the CSV finds no Rebrickable row and stays without a name)
 *   F  in partsOfNewestInventories() `DISTINCT ON … version DESC` dropped (every inventory) → red: “the parts of
 *      the minifigs …” (pe-old of the first version lands under the figure)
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

/** Rebrickable as the test wants it: set parts, minifigs and BrickLink numbers per set or number;
 * every question lands in `calls` (`parts:<set>`, `figs:<set>`, `nums:<a,b>`).
 * @param {import('node:test').TestContext} t
 * @param {{ parts?: Record<string, unknown[]>, figs?: Record<string, unknown[]>, bl?: Record<string, string | null> }} [o]
 */
function rebrickable(t, { parts = {}, figs = {}, bl = {} } = {}) {
  /** @type {string[]} */
  const calls = [];
  testSources(t, {
    getRbKey: async () => 'test-key',
    setParts: async function* (/** @type {string} */ n) {
      calls.push(`parts:${n}`);
      yield* parts[n] ?? [];
    },
    setMinifigs: async (/** @type {string} */ n) => {
      calls.push(`figs:${n}`);
      return figs[n] ?? [];
    },
    partsByNumbers: async function* (/** @type {string[]} */ numbers) {
      calls.push(`nums:${numbers.join(',')}`);
      const known = numbers.filter(pn => pn in bl);
      yield { asked: numbers, parts: known.map(pn => ({ partNumber: pn, blNumber: bl[pn] })) };
    },
  });
  return calls;
}

/** @param {string} num @param {string} name @param {unknown} color
 * @param {{ img?: string, bl?: unknown, quantity?: number }} [o]
 */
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
  await db.run(`DELETE FROM rb_inventory_parts WHERE inventory_id IN (99902, 99903, 99904)`);
  await db.run(`DELETE FROM rb_inventories WHERE id IN (99902, 99903, 99904)`);
  await db.run(`DELETE FROM rb_sets WHERE set_num IN ($1, $2)`, [SET, FIG]);
  await db.run(`INSERT INTO rb_sets (set_num, name) VALUES ($1, 'Enrichment set'), ($2, 'Enrichment figure')`, [
    SET,
    FIG,
  ]);
  // The figure has an older inventory (version 1) whose part must not count.
  await db.run(
    `INSERT INTO rb_inventories (id, set_num, version) VALUES (99902, $1, 1), (99903, $2, 2), (99904, $2, 1)`,
    [SET, FIG],
  );
  await db.run(`INSERT INTO rb_inventory_parts (inventory_id, part_num, color_id, quantity, is_spare) VALUES
    (99902, 'pe-a', 99201, 2, false), (99902, 'pe-b', NULL, 1, false), (99902, 'pe-spare', 99201, 1, true),
    (99903, 'pe-head', 99201, 1, false), (99903, 'pe-a', 99201, 1, false), (99904, 'pe-old', 99201, 1, false)`);
}

test('parts enrichment from Rebrickable', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  await seed();
  const d = testServices();

  await t.test('without an API key nothing is asked and nothing written', async t2 => {
    const calls = rebrickable(t2);
    testSources(t2, { getRbKey: async () => /** @type {null} */ (null) });
    await d.catalogSync.enrichSetParts(SET);
    assert.deepEqual(calls, []);
    assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM set_parts WHERE set_number = $1', [SET])).n, 0);
  });

  await t.test('the parts list gets names, colors, images and BrickLink numbers', async t2 => {
    const calls = rebrickable(t2, {
      parts: {
        [SET]: [
          partOf('pe-a', 'Brick A', RED, { img: 'https://cdn.rebrickable.com/pe-a.png', quantity: 2 }),
          partOf('pe-b', 'Brick B', { id: NO_COLOR, name: '[No Color]', rgb: '05131D' }),
        ],
      },
      bl: { 'pe-a': 'bl-a', 'pe-b': null },
      figs: { [SET]: [{ figNumber: FIG, figName: 'Enrichment figure', quantity: 1, imageUrl: null }] },
    });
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
    assert.deepEqual(calls, [`parts:${SET}`, 'nums:pe-a,pe-b', `figs:${SET}`], 'one question per kind');
  });

  await t.test('a second run asks Rebrickable nothing for looked-up parts', async t2 => {
    // pe-b was looked up without a differing number: that is noted as an empty row.
    await db.run(`INSERT INTO bl_mapping (type, rb_id, bl_id) VALUES ('part', 'pe-b', NULL)`);
    const calls = rebrickable(t2);
    await d.catalogSync.enrichSetParts(SET);
    assert.deepEqual(calls, []);
  });

  await t.test(
    'the parts of the minifigs are stored under the figure; only unknown numbers are looked up',
    async t2 => {
      const calls = rebrickable(t2, { bl: { 'pe-head': '3626' } });
      await d.catalogSync.enrichSetMinifigs(SET);
      assert.deepEqual(calls, ['nums:pe-head'], 'pe-a has a BrickLink number already');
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
