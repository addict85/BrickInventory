/**
 * The filter of the tabs „Teile" and „Minifiguren" hits BOTH lists.
 *
 * ── Counter-checks (MEASURED on 20.10., numbers copied) ──────────────────
 *
 * Starting point: `# pass 11 / # fail 0` (ten cases and their wrapper). Every
 * counter-check is ONE change, reverted afterwards (the files were
 * compared against their backup).
 *
 *   A  `search` ignored in manualPartsList (`if (false && search)`)
 *      → `pass 4 / fail 7`. SIX cases are red: part number, name,
 *        BrickLink number, “without hits … empty”, “search text and storage location
 *        together” and “the set part stays out”. The first reports
 *        „die Suche nach 3001 liefert 3001,3002,3003 — erwartet nur 3001".
 *        That is the owner's finding, in numbers.
 *   B  `search` ignored in readManualMinifigs
 *      → `pass 9 / fail 2`. The figure case is red. That it is only one
 *        is the reason why this gap stayed unnoticed for so long: nobody
 *        searches the minifigures tab for a manually captured figure
 *        before noticing it with the parts.
 *   C  the BrickLink number removed from teileSuche()
 *      → `pass 8 / fail 3`. TWO cases are red: “the search finds the
 *        BrickLink number from the tile” (manual list) and “the wall of
 *        set parts searches via the same phrasing”. One change, two
 *        places — exactly for that the expression is merged.
 *   D  the storage location placeholder put BEFORE the search text in `params`, the
 *      numbers left in the SQL
 *      → `pass 9 / fail 2`. Red is “search text and storage location together” with
 *        zero hits: every condition got the value of the other one. The case
 *        stands there exactly for that reason.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL. Without DB: skip, unless
 * REQUIRE_DB=1.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('./helpers/db');
const { holdsMinifig, holdsPart } = require('./helpers/inventory');
const db = testData();

test.after(async () => {
  await db.pool.end().catch(() => {});
});

test('search text and storage location also hit the manually captured lists', { concurrency: 1 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }

  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  {
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  }

  const u = await db.get(`INSERT INTO users (username,password_hash) VALUES ('brickfan','x') RETURNING id`);
  const UID = u.id;

  // Three manually captured parts. At BrickLink 3002 carries a DIFFERENT number —
  // and the tile shows that one (bl_part_number, blNumberSql). Whoever reads it
  // there also types it in.
  await db.run(`INSERT INTO part_catalog (part_number,part_name) VALUES
                  ('3001','Brick 2 x 4'), ('3002','Brick 2 x 2'), ('3003','Brick 2 x 3')`);
  await db.run(`INSERT INTO part_color_catalog (part_number,color_id,color_name) VALUES
                  ('3001',4,'Red'), ('3002',4,'Red'), ('3003',4,'Red')`);
  await db.run(`INSERT INTO bl_mapping (type,rb_id,bl_id) VALUES ('part','3002','9999')`);
  await db.run(`INSERT INTO storage_locations (user_id,name) VALUES ($1,'Kiste 3')`, [UID]);
  const PLACE = (await db.get(`SELECT id FROM storage_locations WHERE name='Kiste 3'`)).id;
  await holdsPart(db, UID, '3001', { colorId: 4, quantity: 10, storageId: PLACE });
  await holdsPart(db, UID, '3002', { colorId: 4, quantity: 5 });
  await holdsPart(db, UID, '3003', { colorId: 4, quantity: 1 });
  // A set part with the same number: it must NEVER show up in this list,
  // not even as a search hit.
  await holdsPart(db, UID, '3001', { setNumber: '10497-1', colorId: 7, quantity: 2 });

  await db.run(`INSERT INTO minifigs_catalog (fig_number,fig_name) VALUES
                  ('fig-000123','Chewbacca'), ('fig-000456','Luke Skywalker')`);
  await holdsMinifig(db, UID, 'fig-000123', { quantity: 1 });
  await holdsMinifig(db, UID, 'fig-000456', { quantity: 2 });

  const parts = _req('src/parts/queries.js');
  const minifigs = _req('src/minifigs/queries.js');
  const numbers = async opt => (await parts.manualPartsList([UID], UID, opt)).map(p => String(p.part_number)).sort();
  const figNumbers = async opt =>
    (await minifigs.readManualMinifigs([UID], UID, opt)).map(f => String(f.fig_number)).sort();

  await t.test('without search text everything is there', async () => {
    assert.deepEqual(
      await numbers({}),
      ['3001', '3002', '3003'],
      'The list without a filter is the reference point for everything that follows',
    );
    assert.deepEqual(await figNumbers({}), ['fig-000123', 'fig-000456']);
  });

  await t.test('the search for the part number leaves only it', async () => {
    const g = await numbers({ search: '3001' });
    assert.deepEqual(
      g,
      ['3001'],
      `The search for 3001 returns ${g.join(',')} — expected only 3001. ` +
        'That is exactly what the owner reported: „passiert nichts".',
    );
  });

  await t.test('the search finds the name from the catalog', async () => {
    assert.deepEqual(
      await numbers({ search: '2 x 3' }),
      ['3003'],
      'The part name lives in part_catalog since migration 0034 — the ' +
        'condition must go through the JOIN, not through parts',
    );
  });

  await t.test('the search finds the BrickLink number from the tile', async () => {
    const g = await numbers({ search: '9999' });
    assert.deepEqual(
      g,
      ['3002'],
      `The search for 9999 returns ${g.join(',') || '(nothing)'} — expected 3002. ` +
        'The tile shows 9999 (bl_part_number); a search that only knows the ' +
        'Rebrickable number does not find what is shown.',
    );
  });

  await t.test('without hits the list stays empty — not full', async () => {
    assert.deepEqual(
      await numbers({ search: '4711' }),
      [],
      'A search text without hits must yield an empty list. If the whole ' +
        'list came back, it would look like „passiert nichts" again.',
    );
  });

  await t.test('the storage location filters the same list', async () => {
    assert.deepEqual(
      await numbers({ storage: 'Kiste 3' }),
      ['3001'],
      'The location filter sits in the same bar and belongs to the same ' + 'promise',
    );
    assert.deepEqual(await numbers({ storage: 'Regal B' }), [], 'A location without parts yields an empty list');
  });

  await t.test('search text and storage location together', async () => {
    assert.deepEqual(
      await numbers({ search: '3001', storage: 'Kiste 3' }),
      ['3001'],
      'Both placeholders are in ONE query; if their numbers are swapped, ' +
        'each condition gets the value of the other and the list ' +
        'is empty',
    );
    assert.deepEqual(
      await numbers({ search: '3002', storage: 'Kiste 3' }),
      [],
      'Both conditions apply together, not alternatively',
    );
  });

  await t.test('the set part stays out, even as a search hit', async () => {
    const all = await parts.manualPartsList([UID], UID, { search: '3001' });
    assert.deepEqual(
      all.map(p => p.color_id),
      [4],
      'This list shows only source=manual. The set part 3001 in colour 7 ' +
        'belongs in the wall below — the search text must not pull it in.',
    );
  });

  await t.test('the figure list searches via number and name', async () => {
    assert.deepEqual(
      await figNumbers({ search: 'chewb' }),
      ['fig-000123'],
      'The figure name lives in minifigs_catalog',
    );
    assert.deepEqual(
      await figNumbers({ search: '000456' }),
      ['fig-000456'],
      'The figure number must match just the same',
    );
  });

  await t.test('the wall of set parts searches via the same phrasing', async () => {
    // teileSuche() is ONE expression for both lists. This assertion holds
    // them together: before, the live path of the set parts did NOT know the
    // BrickLink number, the precomputed summary next to it did
    // — the same search found something different depending on the path.
    const d = await parts.partsQuery([UID], { search: '9999' });
    assert.deepEqual(
      d.parts.map(p => String(p.part_number)),
      ['9999'],
      'The set parts wall does not find the BrickLink number — but it shows ' + 'it (blNumberSql as part_number)',
    );
  });
});
