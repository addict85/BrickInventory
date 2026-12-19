/**
 * A migration that starts with `-- migrate: without-transaction` runs its statements one by one outside a
 * transaction, so CREATE INDEX CONCURRENTLY builds an index without blocking writes. Such a file holds
 * only concurrent index statements; an invalid index left by an aborted build is dropped and built again.
 * A CONCURRENTLY in an ordinary file is refused with the hint to the marker. The files live in a
 * temporary folder (runMigrations' `dir`), with a number above every real migration.
 *
 * Counter-checks (18.12.2026, each alone):
 *   A  the WITHOUT_TRANSACTION branch in runMigrations() removed → red: “builds the index concurrently …”
 *      (PostgreSQL: CREATE INDEX CONCURRENTLY cannot run inside a transaction block)
 *   B  the DROP of an invalid index in applyWithoutTransaction() removed → red: “an invalid index from an
 *      aborted build …” (IF NOT EXISTS keeps the invalid one, indisvalid stays false)
 *   C  the CONCURRENT_STATEMENT check in concurrentStatements() removed → red: “holds nothing but …”
 *      (the ALTER TABLE runs and the file is recorded)
 *   D  the CONCURRENTLY check for ordinary files removed → red: “an ordinary file with CONCURRENTLY …”
 *      (PostgreSQL's message instead of the hint to the marker)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();
const { runMigrations } = _req('db/migrate.js');

const MARKER = '-- migrate: without-transaction\n';

test('migrations without transaction', { concurrency: 1 }, async t => {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const c = await db.pool.connect();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrations-'));
  const write = (/** @type {string} */ name, /** @type {string} */ sql) => fs.writeFileSync(path.join(dir, name), sql);
  const recorded = async (/** @type {string} */ name) =>
    (await c.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])).rowCount === 1;
  const valid = async (/** @type {string} */ name) =>
    (
      await c.query(
        `SELECT i.indisvalid AS ok FROM pg_index i JOIN pg_class x ON x.oid = i.indexrelid WHERE x.relname = $1`,
        [name],
      )
    ).rows[0]?.ok;
  t.after(async () => {
    await c.query(`DELETE FROM schema_migrations WHERE name LIKE '99%-probe-%'`).catch(() => {});
    await c.query('DROP TABLE IF EXISTS concurrent_probe').catch(() => {});
    c.release();
    fs.rmSync(dir, { recursive: true, force: true });
    await db.pool.end().catch(() => {});
  });
  await c.query('DROP TABLE IF EXISTS concurrent_probe');
  await c.query('CREATE TABLE concurrent_probe (id int, v text)');

  await t.test('builds the index concurrently and records the file once', async () => {
    write(
      '9901-probe-index.sql',
      `${MARKER}CREATE INDEX CONCURRENTLY IF NOT EXISTS probe_v ON concurrent_probe (v);\n`,
    );
    assert.deepEqual(await runMigrations(c, { dir }), ['9901-probe-index.sql']);
    assert.equal(await valid('probe_v'), true);
    assert.equal(await recorded('9901-probe-index.sql'), true);
    assert.deepEqual(await runMigrations(c, { dir }), [], 'a second run applies nothing');
  });

  await t.test('an invalid index from an aborted build is dropped and built again', async () => {
    await c.query(`INSERT INTO concurrent_probe VALUES (1, 'a'), (1, 'b')`);
    write(
      '9902-probe-unique.sql',
      `${MARKER}-- one per id\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS probe_id ON concurrent_probe (id);\n`,
    );
    await assert.rejects(runMigrations(c, { dir }), /Migration 9902-probe-unique\.sql failed/);
    assert.equal(await valid('probe_id'), false, 'the aborted build leaves an invalid index');
    assert.equal(await recorded('9902-probe-unique.sql'), false);
    await c.query(`DELETE FROM concurrent_probe WHERE v = 'b'`);
    assert.deepEqual(await runMigrations(c, { dir }), ['9902-probe-unique.sql']);
    assert.equal(await valid('probe_id'), true);
  });

  await t.test('a file without transaction holds nothing but concurrent index statements', async () => {
    write(
      '9903-probe-foreign.sql',
      `${MARKER}CREATE INDEX CONCURRENTLY IF NOT EXISTS probe_v2 ON concurrent_probe (v, id);\n` +
        'ALTER TABLE concurrent_probe ADD COLUMN w int;\n',
    );
    await assert.rejects(runMigrations(c, { dir }), /holds only CREATE INDEX CONCURRENTLY .*found: ALTER TABLE/);
    assert.equal(await valid('probe_v2'), undefined, 'nothing of the file ran');
    assert.equal(await recorded('9903-probe-foreign.sql'), false);
    fs.rmSync(path.join(dir, '9903-probe-foreign.sql'));
  });

  await t.test('an ordinary file with CONCURRENTLY names the marker', async () => {
    write('9904-probe-ordinary.sql', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS probe_v3 ON concurrent_probe (v);\n');
    await assert.rejects(
      runMigrations(c, { dir }),
      /cannot run in a transaction; start the file with "-- migrate: without-transaction"/,
    );
    assert.equal(await recorded('9904-probe-ordinary.sql'), false);
  });
});
