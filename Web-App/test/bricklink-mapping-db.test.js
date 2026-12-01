/**
 * Since db/base.sql the state BEFORE this migration no longer exists: the
 * cases on latch, addendum and intermediate state have been dropped. What is checked
 * is the final state and the read paths.
 *
 *      COUNTER-CHECK: if the mapping changes, the response follows.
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
const db = testData();
const { holdsMinifig, holdsPart } = require('./helpers/inventory');

// The same rationale as in test/set-quantity-from-entries-db.test.js: this
// file builds the database from scratch several times.
test.after(async () => {
  try {
    await db.run('DROP SCHEMA public CASCADE');
    await db.run('CREATE SCHEMA public');
    await db.initSchema();
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  } catch (e) {
    console.error('[bricklink-zuordnung] cleanup failed:', e.message);
  }
  await db.pool.end().catch(() => {});
});

const columnsOf = async table =>
  (await db.all(`SELECT column_name FROM information_schema.columns WHERE table_name=$1`, [table]))
    .map(r => r.column_name)
    .sort();

const tableFound = async name => !!(await db.get(`SELECT to_regclass($1) AS t`, [name]))?.t;

const dbFound = async t => {
  try {
    await db.run('SELECT 1');
    return true;
  } catch (e) {
    noDb(t, e);
    return false;
  }
};

test('after the whole chain the numbers are only in bl_mapping', { concurrency: 1 }, async t => {
  if (!(await dbFound(t))) return;

  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();

  // The pre-state before the migrations no longer exists: an empty
  // database gets db/base.sql. What is checked is the final state.
  const client = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(client);
  } finally {
    client.release();
  }

  // ── Afterwards: the copies are gone ─────────────────────────────────────
  assert.ok(
    !(await columnsOf('parts')).includes('bl_part_number'),
    'parts.bl_part_number is still there after all migrations',
  );
  assert.ok(
    !(await columnsOf('set_parts_catalog')).includes('bl_part_number'),
    'set_parts_catalog.bl_part_number is still there after all migrations',
  );
  assert.ok(
    !(await columnsOf('minifigs')).includes('bl_fig_number'),
    'minifigs.bl_fig_number is still there after all migrations',
  );
  assert.ok(
    !(await tableFound('rb_bl_mapping')),
    'rb_bl_mapping still exists — its content is in bl_mapping as kind part',
  );

  // ── And the mapping stands ──────────────────────────────────────────────
  const z = await columnsOf('bl_mapping');
  assert.deepEqual(
    z,
    ['bl_id', 'fetched_at', 'rb_id', 'type'],
    `bl_mapping does not have the intended columns: ${z.join(', ')}`,
  );

  // The kind is constrained — a typo should not pass as a fourth kind
  // and silently create invisible rows there.
  await assert.rejects(
    () => db.run(`INSERT INTO bl_mapping (type, rb_id) VALUES ('teil','x')`),
    /bl_mapping_type|check constraint/,
    'An invented kind is accepted — then there are rows that no ' + 'read query will ever find',
  );
  for (const type of ['part', 'fig', 'set']) {
    await db.run(`INSERT INTO bl_mapping (type, rb_id) VALUES ($1,'x') ` + `ON CONFLICT DO NOTHING`, [type]);
  }
  assert.equal(
    (await db.get(`SELECT COUNT(*)::int AS c FROM bl_mapping WHERE rb_id='x'`)).c,
    3,
    'Not all three kinds are allowed — the owner’s requirement names minifigs, ' + 'parts AND sets',
  );
  await db.run(`DELETE FROM bl_mapping WHERE rb_id='x'`);

  // The index for the uniqueness check of the latch.
  const idx = (await db.all(`SELECT indexname AS "indexName" FROM pg_indexes WHERE tablename='bl_mapping'`)).map(
    r => r.indexName,
  );
  assert.ok(idx.includes('idx_bl_mapping_bl'), `idx_bl_mapping_bl is missing — found: ${idx.join(', ')}`);
});

test('the read paths deliver the BrickLink number from the mapping', { concurrency: 1 }, async t => {
  if (!(await dbFound(t))) return;

  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  const c0 = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c0);
  } finally {
    c0.release();
  }

  const u = await db.get(`INSERT INTO users (username,password_hash) VALUES ('blleser','x') RETURNING id`);
  const uid = u.id;

  // A manual part and a manual minifigure, both with a DEVIATING
  // BrickLink number in the mapping.
  await db.run(`INSERT INTO part_catalog (part_number,part_name) VALUES ('3070b','Tile 1x1')
                ON CONFLICT (part_number) DO NOTHING`);
  await db.run(`INSERT INTO part_color_catalog (part_number,color_id,color_name)
                VALUES ('3070b',0,'Schwarz') ON CONFLICT (part_number,color_id) DO NOTHING`);
  await db.run(`INSERT INTO minifigs_catalog (fig_number,fig_name) VALUES ('fig-9','Testfigur')
                ON CONFLICT (fig_number) DO NOTHING`);
  // Stock row AND entry in one — since migration 0038 the item count
  // is only there.
  await holdsPart(db, uid, '3070b', { quantity: 5, colorId: 0, price: 1.0 });
  await holdsMinifig(db, uid, 'fig-9', { quantity: 2, price: 5.0 });
  await db.run(`INSERT INTO bl_mapping (type,rb_id,bl_id) VALUES
                ('part','3070b','3070'), ('fig','fig-9','sw9999')`);

  const H = _req('src/parts/queries.js');
  const M = _req('src/minifigs/queries.js');

  const parts = await H.manualPartsList([uid], uid);
  const part = (Array.isArray(parts) ? parts : parts.parts || []).find(p => p.part_number === '3070b');
  assert.ok(part, `The part is missing in the response: ${JSON.stringify(parts).slice(0, 300)}`);
  assert.equal(
    part.bl_part_number,
    '3070',
    `bl_part_number came as ${part.bl_part_number} instead of 3070 — the list does not read the ` +
      'number from bl_mapping',
  );

  const figs = await M.readManualMinifigs([uid], uid);
  const fig = (Array.isArray(figs) ? figs : figs.minifigs || []).find(f => f.fig_number === 'fig-9');
  assert.ok(fig, `The minifig is missing in the response: ${JSON.stringify(figs).slice(0, 300)}`);
  assert.equal(fig.bl_fig_number, 'sw9999', `bl_fig_number came as ${fig.bl_fig_number} instead of sw9999`);

  // ── COUNTER-CHECK: change the mapping ────────────────────────────────────
  //
  // The core of this test. Without it the values above could be right by chance —
  // say from another source that happens to say the same. Only when the
  // response FOLLOWS a change is it proven where it comes from.
  await db.run(`UPDATE bl_mapping SET bl_id='3070neu' WHERE type='part' AND rb_id='3070b'`);
  await db.run(`UPDATE bl_mapping SET bl_id='sw0000'  WHERE type='fig'  AND rb_id='fig-9'`);

  const parts2 = await H.manualPartsList([uid], uid);
  const part2 = (Array.isArray(parts2) ? parts2 : parts2.parts || []).find(p => p.part_number === '3070b');
  assert.equal(
    part2.bl_part_number,
    '3070neu',
    `The parts list does not follow the mapping: ${part2.bl_part_number} instead of 3070neu`,
  );

  const secondFigs = await M.readManualMinifigs([uid], uid);
  const fig2 = (Array.isArray(secondFigs) ? secondFigs : secondFigs.minifigs || []).find(f => f.fig_number === 'fig-9');
  assert.equal(
    fig2.bl_fig_number,
    'sw0000',
    `The minifig list does not follow the mapping: ${fig2.bl_fig_number} instead of sw0000`,
  );

  // ── And WITHOUT a mapping the Rebrickable number applies ─────────────────
  //
  // The mapping only records the DEVIATION. No entry means “is called the
  // same there" — and not “empty": as a grouping key a NULL value
  // would fall into its own group, and every part without a mapping would stand
  // individually in the list.
  await db.run(`DELETE FROM bl_mapping WHERE type='part' AND rb_id='3070b'`);
  const parts3 = await H.manualPartsList([uid], uid);
  const part3 = (Array.isArray(parts3) ? parts3 : parts3.parts || []).find(p => p.part_number === '3070b');
  assert.equal(
    part3.bl_part_number,
    '3070b',
    `Without a mapping the Rebrickable number must come out, not ${part3.bl_part_number}`,
  );
});
