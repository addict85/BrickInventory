/**
 * schema_migrations carries a checksum per migration; if an already
 * applied file was changed afterwards, runMigrations() aborts with a
 * message that names the file. A missing sum (applied before the check)
 * is filled in. Installations from before the English schema named the column `pruefsumme`.
 *
 * Counter-checks (measured on 30.10.2026):
 *   A  the comparison `r.checksum !== actual` (then `pruefsumme`) removed in checkApplied() →
 *      red: “a changed migration stops the startup” (no error)
 *   B  the filling in of missing sums removed → red: “a missing sum
 *      is filled in”
 *   C  (06.12.2026) renameChecksumColumn() in db/migrate.ts not called → red: “an installation
 *      with the old column name …” (column "checksum" does not exist)
 *   D  (17.12.2026) the FOLDED_MIGRATIONS comparison in checkApplied() removed → red: “a folded
 *      migration keeps its sum …” (an altered folded row passes)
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
const { runMigrations } = _req('db/migrate.js');

const PROBE = '0077-wechselkurse.sql';
/** Folded into db/base.sql: the file is gone, the row of a grown database stays. */
const FOLDED = '0018-lagerort.sql';

test('checksums of the migrations', { concurrency: 1 }, async t => {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const c = await db.pool.connect();
  const sum = async () =>
    (await c.query('SELECT checksum FROM schema_migrations WHERE name = $1', [PROBE])).rows[0].checksum;
  t.after(async () => {
    await c.query('UPDATE schema_migrations SET checksum = NULL WHERE name = $1', [PROBE]).catch(() => {});
    await c.query('UPDATE schema_migrations SET checksum = $2 WHERE name = $1', [FOLDED, folded]).catch(() => {});
    await runMigrations(c).catch(() => {});
    c.release();
    await db.pool.end().catch(() => {});
  });
  const original = await sum();
  const folded = (await c.query('SELECT checksum FROM schema_migrations WHERE name = $1', [FOLDED])).rows[0]?.checksum;

  await t.test('a folded migration keeps its sum although its file is gone', async () => {
    assert.match(folded, /^[0-9a-f]{64}$/, 'the base carries the folded row');
    assert.deepEqual(await runMigrations(c), [], 'the unchanged folded row passes');
    await c.query(`UPDATE schema_migrations SET checksum = repeat('1', 64) WHERE name = $1`, [FOLDED]);
    await assert.rejects(runMigrations(c), /already applied were changed afterwards: 0018-lagerort\.sql/);
    await c.query('UPDATE schema_migrations SET checksum = $2 WHERE name = $1', [FOLDED, folded]);
  });
  assert.match(original, /^[0-9a-f]{64}$/, 'the migration carries a SHA-256 sum');

  await t.test('a missing sum is filled in', async () => {
    await c.query('UPDATE schema_migrations SET checksum = NULL WHERE name = $1', [PROBE]);
    assert.deepEqual(await runMigrations(c), []);
    assert.equal(await sum(), original);
  });

  await t.test('an installation with the old column name keeps its sums, twice in a row', async () => {
    await c.query('ALTER TABLE schema_migrations RENAME COLUMN checksum TO pruefsumme');
    assert.deepEqual(await runMigrations(c), []);
    assert.deepEqual(await runMigrations(c), []);
    assert.equal(await sum(), original);
    const columns = await c.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'schema_migrations' ORDER BY 1`,
    );
    assert.deepEqual(
      columns.rows.map(r => r.column_name),
      ['applied_at', 'checksum', 'name'],
    );
  });

  await t.test('a changed migration stops the startup', async () => {
    await c.query(`UPDATE schema_migrations SET checksum = repeat('0', 64) WHERE name = $1`, [PROBE]);
    await assert.rejects(
      runMigrations(c),
      new RegExp(
        `migration\\(s\\) already applied were changed afterwards: ${PROBE.replace('.', '\\.')}\\. Restore the old content`,
      ),
    );
  });
});
