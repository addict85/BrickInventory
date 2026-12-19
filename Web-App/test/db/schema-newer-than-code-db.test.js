/**
 * An older image on a database that newer migrations already changed refuses to start, naming the
 * migration; a name below the last file (cut off before MINIMUM_VERSION) stays allowed.
 *
 * Counter-checks (measured on 15.12.2026):
 *   A  refuseNewerSchema() returns at once → red: “runMigrations refuses …”, “the runtime role …”
 *      and “the start reports StartRefused …” (no rejection)
 *   B  the condition `name > last` dropped → red: “a cut-off old migration is no reason …”
 *   C  the catch in schemaReady() (startup/database.ts) removed → red: “the start reports StartRefused …”
 *      (SchemaNewerThanCode instead)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();
const { runMigrations, openMigrations } = _req('db/migrate.js');
const { schemaReady, StartRefused } = _req('startup/database.js');

const FUTURE = '9999-future.sql';
const CUT_OFF = '0001-cut-off-long-ago.sql';

test('a database newer than the code', { concurrency: 1 }, async t => {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const c = await db.pool.connect();
  /** @param {string} name */
  const drop = name => c.query('DELETE FROM schema_migrations WHERE name = $1', [name]);
  t.after(async () => {
    await drop(FUTURE).catch(() => {});
    await drop(CUT_OFF).catch(() => {});
    c.release();
    await db.pool.end().catch(() => {});
  });

  await t.test('a cut-off old migration is no reason to refuse', async () => {
    await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [CUT_OFF]);
    assert.deepEqual(await runMigrations(c), []);
    assert.deepEqual(await openMigrations(c), []);
    await drop(CUT_OFF);
  });

  await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [FUTURE]);

  await t.test('runMigrations refuses and names the migration', async () => {
    await assert.rejects(runMigrations(c), /database is newer than this version \(migration 9999-future\.sql/);
  });

  await t.test('the runtime role refuses too (openMigrations)', async () => {
    await assert.rejects(openMigrations(c), /migration 9999-future\.sql/);
  });

  await t.test('the start reports StartRefused with the way back', async () => {
    await assert.rejects(
      schemaReady(db, /** @type {any} */ ({ settings: {} })),
      e => e instanceof StartRefused && /restore the backup/.test(/** @type {Error} */ (e).message),
    );
  });
});
