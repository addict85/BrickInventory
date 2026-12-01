/**
 * What a spare part is is decided by ONE place.
 *
 * Counter-check: is_spare read as the string 't' in the response mapping → red “the response carries a real boolean”.
 */
require('./helpers/system-frame');
const test = require('node:test');
const { after } = require('node:test');
const assert = require('node:assert/strict');
const { testData } = require('./helpers/sources');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const _req = require('./helpers/sources').buildAndRequire();
const { noDb } = require('./helpers/db');
const { holdsSet, holdsPart } = require('./helpers/inventory');
const db = testData();

after(() => db.pool.end().catch(() => {}));

test('the response carries a real boolean', async t => {
  try {
    await db.get('SELECT 1');
  } catch {
    noDb(t);
    return;
  }
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  // initSchemaOnce() — not initSchema(): afterwards it runs the
  // numbered migrations (db/database.ts, `const applied = await
  // runMigrations(client)`). The catalogs from migration 0034 only exist there,
  // and since 0034 the spare part flag stands in set_parts_catalog.
  await db.initSchemaOnce();

  await db.run(`INSERT INTO users (username,password_hash) VALUES ('spare','x')`);
  const uid = (await db.get(`SELECT id FROM users WHERE username='spare'`)).id;
  await holdsSet(db, uid, '75192-1', 1);
  // ── is_spare belongs to the PARTS LIST of the set, not to the part ────────────
  //
  // Since migration 0034 it stands in set_parts_catalog, and that is the
  // right place: the same brick is a spare part in one set and a required part in the
  // next. The question of this test stays the same — does a real
  // boolean arrive at the reader.
  await db.run(`INSERT INTO set_parts (set_number,part_number,color_id,quantity,is_spare)
                VALUES ('75192-1','3001',4,10,true),
                       ('75192-1','3020',0,2,false)`);
  await holdsPart(db, uid, '3001', { setNumber: '75192-1', quantity: 10, colorId: 4 });
  await holdsPart(db, uid, '3020', { setNumber: '75192-1', quantity: 2, colorId: 0 });

  const { partsQuery } = _req('src/parts/queries.js');
  const parts = (await partsQuery([uid], { page_size: 60 })).parts || [];
  assert.equal(parts.length, 2, 'precondition');
  for (const p of parts) {
    assert.equal(
      typeof p.is_spare,
      'boolean',
      `${p.part_number}: is_spare is ${JSON.stringify(p.is_spare)} (${typeof p.is_spare}). ` +
        'As the string "0" the value would be TRUTHY in JavaScript — exactly the trap ' +
        'because of which the badge was never drawn.',
    );
  }
  assert.equal(parts.find(p => p.part_number === '3001').is_spare, true);
  assert.equal(parts.find(p => p.part_number === '3020').is_spare, false);
});
