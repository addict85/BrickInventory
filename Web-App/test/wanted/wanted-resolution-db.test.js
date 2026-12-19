/**
 * Mapping a BrickLink wanted list to Rebrickable numbers (src/wanted/wantedResolution.ts): the local
 * levels and their order, the Rebrickable fallback with its limit and abort, the hand corrections,
 * and the descriptions the import preview shows.
 *
 * Counter-checks (08.12.2026), each alone in wantedResolution.ts:
 *   A  in resolveLocalOn() `else if (own.has(key)) continue` removed → red: “the account's own mapping
 *      wins over the shared one” (the shared, stronger level replaced the account's own note)
 *   B  the catalog hit before the mapping (branches swapped) → red: “a mapping beats a catalog hit …”
 *   C  in resolveViaRebrickableOn() `if (asked >= limit) break` removed → red: “Rebrickable is asked
 *      only for parts without a number, up to the limit”
 *   D  RebrickableLocked counted as 'failure' → red: “a locked Rebrickable ends the run with its reason”
 *   E  correctedQuantity() accepts 0 → red: “corrections are checked against the item and its values”
 *   F  `confidence` always 'corrected' on a change → red: “only a changed number counts as corrected”
 *   G  describeFound() `guessed: x.guessed` without the find → red: “guessed only when something was found”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testSources, asAccount } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const R = _req('src/wanted/wantedResolution.js');
const { RebrickableLocked } = _req('src/externalSources/index.js');

const NAME = 'wanted_resolution_test';
let uid = 0;

/** A wanted item as the parser delivers it.
 * @param {string} kind
 * @param {string} blId
 * @param {{ blColor?: number, quantity?: number, condition?: unknown, maxPrice?: unknown }} [o]
 */
const item = (kind, blId, o = {}) => ({
  kind,
  blId,
  blColor: o.blColor ?? null,
  quantity: o.quantity ?? 1,
  condition: o.condition ?? null,
  maxPrice: o.maxPrice ?? null,
});
/** @param {string} kind @param {string} blId
 * @param {{ rbId?: string, rbColor?: number, rbColorName?: string, rbColorHex?: unknown, confidence?: string, quantity?: number, blColor?: number }} [o]
 */
const resolved = (kind, blId, o = {}) => ({
  items: item(kind, blId, o),
  rbId: o.rbId ?? null,
  rbColor: o.rbColor ?? null,
  rbColorName: o.rbColorName ?? null,
  rbColorHex: o.rbColorHex ?? null,
  confidence: o.confidence ?? null,
  colorPending: false,
});

async function seed() {
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  await db.run(`DELETE FROM bl_mapping WHERE rb_id LIKE 'wr-%' OR bl_id LIKE 'wr-%'`);
  await db.run(`DELETE FROM part_catalog WHERE part_number LIKE 'wr-%'`);
  await db.run(`DELETE FROM rb_parts WHERE part_num LIKE 'wr-%'`);
  await db.run(`DELETE FROM minifigs_catalog WHERE fig_number LIKE 'wr-%'`);
  await db.run(`DELETE FROM rb_colors WHERE id IN (99101, 99102)`);
  // wr-bl1: shared mapping to wr-rb1, the account's own to wr-own; wr-bl2: noted as identical;
  // wr-bl3: shared mapping to wr-rb3, but the account noted it as identical (a weaker level that still
  // wins); wr-cat: in the catalog and also mapped (the mapping must win); wr-plain: catalog only.
  await db.run(`INSERT INTO bl_mapping (type, rb_id, bl_id) VALUES
    ('part', 'wr-rb1', 'wr-bl1'), ('part', 'wr-bl2', NULL), ('part', 'wr-rbcat', 'wr-cat'), ('part', 'wr-rb3', 'wr-bl3')`);
  await db.run(
    `INSERT INTO bl_mapping_custom (user_id, type, rb_id, bl_id) VALUES ($1, 'part', 'wr-own', 'wr-bl1'),
       ($1, 'part', 'wr-bl3', 'wr-bl3')`,
    [uid],
  );
  await db.run(`INSERT INTO part_catalog (part_number, part_name) VALUES
    ('wr-cat', 'Catalog brick'), ('wr-plain', 'Plain brick'), ('wr-rb1', 'Mapped brick')`);
  await db.run(
    `INSERT INTO rb_parts (part_num, name, part_img_url) VALUES ('wr-rb1', 'Mapped brick', 'https://img/rb1.png')`,
  );
  await db.run(
    `INSERT INTO minifigs_catalog (fig_number, fig_name, image_url) VALUES ('wr-fig', 'Figure', 'https://img/f.png')`,
  );
  await db.run(`INSERT INTO rb_colors (id, name, rgb, bl_color_id) VALUES
    (99101, 'Testrot', 'C91A09', 9901), (99102, 'Testblau', '0055BF', NULL)`);
}

test('wanted list resolution', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  await seed();

  await t.test('an empty list asks nothing', async () => {
    assert.deepEqual(await asAccount(uid, () => R.resolveLocalOn([], uid)), []);
  });

  await t.test("the account's own mapping wins over the shared one", async () => {
    const [own] = await asAccount(uid, () => R.resolveLocalOn([item('part', 'wr-bl1')], uid));
    assert.equal(own.rbId, 'wr-own');
    assert.equal(own.confidence, 'mapped');
    const [shared] = await asAccount(uid, () => R.resolveLocalOn([item('part', 'wr-bl1')], null));
    assert.equal(shared.rbId, 'wr-rb1', 'without an account the shared mapping applies');
    const [identical] = await asAccount(uid, () => R.resolveLocalOn([item('part', 'wr-bl3')], uid));
    assert.deepEqual(
      [identical.rbId, identical.confidence],
      ['wr-bl3', 'same_number'],
      "the account's own note wins even over a stronger shared level",
    );
  });

  await t.test('a mapping beats a catalog hit, and "noted as identical" is its own level', async () => {
    const out = await asAccount(uid, () =>
      R.resolveLocalOn([item('part', 'wr-cat'), item('part', 'wr-bl2'), item('part', 'wr-plain')], uid),
    );
    assert.deepEqual(
      out.map((/** @type {{ rbId: string, confidence: string }} */ a) => [a.rbId, a.confidence]),
      [
        ['wr-rbcat', 'mapped'],
        ['wr-bl2', 'same_number'],
        ['wr-plain', 'catalog_match'],
      ],
    );
  });

  await t.test('a known BrickLink color is mapped, an unknown one stays pending', async () => {
    const [known, unknown, none] = await asAccount(uid, () =>
      R.resolveLocalOn(
        [
          item('part', 'wr-plain', { blColor: 9901 }),
          item('part', 'wr-plain', { blColor: 4242 }),
          item('part', 'wr-x'),
        ],
        uid,
      ),
    );
    assert.deepEqual(
      [known.rbColor, known.rbColorName, known.rbColorHex, known.colorPending],
      [99101, 'Testrot', 'C91A09', false],
    );
    assert.deepEqual([unknown.rbColor, unknown.colorPending], [null, true]);
    assert.deepEqual(
      [none.rbId, none.confidence, none.colorPending],
      [null, null, false],
      'nothing found, nothing pending',
    );
  });

  await t.test('Rebrickable is asked only for parts without a number, up to the limit', async t2 => {
    /** @type {string[]} */
    const asked = [];
    testSources(t2, {
      blPartToRb: async (/** @type {string} */ bl) => {
        asked.push(bl);
        return bl === 'wr-q1' ? 'wr-found' : null;
      },
      blFilterIneffective: () => false,
    });
    /** @type {string[]} */
    const steps = [];
    const r = await R.resolveViaRebrickableOn(
      [
        resolved('part', 'wr-q1'),
        resolved('part', 'wr-done', { rbId: 'wr-done' }),
        resolved('fig', 'wr-figq'),
        resolved('part', 'wr-q2'),
        resolved('part', 'wr-q3'),
      ],
      2,
      (/** @type {{ done: number, total: number }} */ s) => steps.push(`${s.done}/${s.total}`),
    );
    assert.deepEqual(asked, ['wr-q1', 'wr-q2'], 'no figure, no resolved part, nothing beyond the limit');
    assert.deepEqual([r.asked, r.found, r.aborted], [2, 1, undefined]);
    assert.deepEqual([r.up[0].rbId, r.up[0].confidence], ['wr-found', 'rebrickable']);
    assert.equal(r.up[4].rbId, null);
    assert.deepEqual(steps, ['1/2', '2/2'], 'the bar counts against what it really asks');
  });

  await t.test('a locked Rebrickable ends the run with its reason, any other error as failure', async t2 => {
    testSources(t2, {
      blPartToRb: async () => {
        throw new RebrickableLocked('quota', 'daily limit');
      },
      blFilterIneffective: () => true,
    });
    const locked = await R.resolveViaRebrickableOn([resolved('part', 'wr-a'), resolved('part', 'wr-b')]);
    assert.deepEqual([locked.aborted, locked.asked, locked.filterIneffective], ['quota', 1, true]);

    testSources(t2, {
      blPartToRb: async () => {
        throw new Error('connection reset');
      },
    });
    const broken = await R.resolveViaRebrickableOn([resolved('part', 'wr-a')]);
    assert.equal(broken.aborted, 'failure');
  });

  await t.test('corrections are checked against the item and its values', () => {
    const up = [resolved('part', 'wr-a', { quantity: 2 }), resolved('set', '75192-1')];
    const {
      applied,
      rejected,
      up: after,
    } = R.applyCorrections(up, [
      { index: 0, bl_id: 'wr-other', kind: 'part', rb_id: 'x' },
      { index: 0, bl_id: 'wr-a', kind: 'fig', rb_id: 'x' },
      { index: 5, bl_id: 'wr-a', kind: 'part', rb_id: 'x' },
      { index: 0, bl_id: 'wr-a', kind: 'part', quantity: 0 },
      { index: 0, bl_id: 'wr-a', kind: 'part', condition: 'X' },
      { index: 0, bl_id: 'wr-a', kind: 'part', purchase_price: -1 },
      { index: 1, bl_id: '75192-1', kind: 'set', quantity: 3, condition: 'U', purchase_price: 0 },
      { index: 0, bl_id: 'wr-a', kind: 'part', quantity: 2 },
    ]);
    assert.equal(rejected.length, 6, 'foreign number, foreign kind, missing index, quantity 0, condition X, price -1');
    assert.equal(applied, 1, 'an unchanged value is no correction');
    assert.deepEqual(
      [after[1].items.quantity, after[1].items.condition, after[1].items.maxPrice],
      [3, 'U', null],
      'price 0 means none',
    );
    assert.equal(after[0], up[0], 'the rejected item stays as it was');
  });

  await t.test('only a changed number counts as corrected; a new color forgets the old name', () => {
    const base = resolved('part', 'wr-a', {
      blColor: 9901,
      rbId: 'wr-rb',
      rbColor: 99101,
      rbColorName: 'Testrot',
      confidence: 'catalog_match',
    });
    const { up } = R.applyCorrections(
      [base, base, base],
      [
        { index: 0, bl_id: 'wr-a', kind: 'part', quantity: 4 },
        { index: 1, bl_id: 'wr-a', kind: 'part', rb_color: 99102 },
        { index: 2, bl_id: 'wr-a', kind: 'part', rb_color: null },
      ],
    );
    assert.deepEqual([up[0].confidence, up[0].items.quantity, up[0].rbColorName], ['catalog_match', 4, 'Testrot']);
    assert.deepEqual([up[1].confidence, up[1].rbColor, up[1].rbColorName], ['corrected', 99102, null]);
    assert.equal(up[2].colorPending, true, 'a cleared color of a colored item is pending again');
  });

  await t.test('a color entered by hand gets its name', async () => {
    const [filled, untouched] = await R.backfillColors([
      resolved('part', 'wr-a', { rbId: 'wr-a', rbColor: 99102 }),
      resolved('part', 'wr-b', { rbId: 'wr-b', rbColor: 99101, rbColorName: 'kept' }),
    ]);
    assert.deepEqual([filled.rbColorName, filled.rbColorHex], ['Testblau', '0055BF']);
    assert.equal(untouched.rbColorName, 'kept');
  });

  await t.test('guessed only when something was found under the BrickLink number', async () => {
    const out = await R.describeItem([
      resolved('part', 'wr-x', { rbId: 'wr-rb1' }),
      resolved('part', 'wr-plain'),
      resolved('part', 'wr-nothing'),
      resolved('fig', 'wr-fig'),
      resolved('fig', 'wr-nofig'),
    ]);
    assert.deepEqual(out.get(0), { name: 'Mapped brick', image: 'https://img/rb1.png', guessed: false });
    assert.deepEqual(out.get(1), { name: 'Plain brick', image: null, guessed: true });
    assert.deepEqual(out.get(2), { name: null, image: null, guessed: false });
    assert.deepEqual(out.get(3), { name: 'Figure', image: 'https://img/f.png', guessed: true });
    assert.deepEqual(out.get(4), { name: null, image: null, guessed: false }, 'a figure nobody knows');
  });
});
