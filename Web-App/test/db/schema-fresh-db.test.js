/**
 * A fresh database, built as at the first start: every account column
 * has a foreign key on users, an account can be deleted including everything,
 * and a second start changes nothing in the schema.
 *
 * Counter-checks (measured on 27.10.):
 *   A  migration 0043 renamed to .sql.aus → red: “every account column has a
 *      foreign key” (seven columns), “an account disappears completely” and
 *      “deleting searches via an index” (account_link_invites)
 *   E  in 0043 the key also on parts_version_user → red: “an account
 *      disappears completely” (the deletion fails on the counting trigger)
 *   B  the index idx_qr_login_user removed in 0043 → red: “deleting searches
 *      via an index”
 *   C  the second start via initSchema() instead of initSchemaOnce() → red: “a
 *      second start changes nothing in the schema” — initSchema creates the columns
 *      deleted by 0036 to 0038 again. That is why it runs only once.
 *   F  a column deleted in db/schema-snapshot.sql → red: “db/schema-snapshot.sql
 *      shows the schema that results”; likewise a new migration without a newly
 *      generated file
 *   D  (08.11.) initSchema() without the check for an empty database → red:
 *      “a second start changes nothing in the schema” and “even a forced
 *      run …” (the base fails on existing tables)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL (may create databases).
 *
 * @superuser
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const BASIS = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { testName, cleanRemainder, id } = require('../helpers/test-names');
const { catalogSet } = require('../helpers/inventory');
const NAME = testName('schema_frisch');
const target = new URL(BASIS);
target.pathname = '/' + NAME;
process.env.DATABASE_URL = target.toString();

const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');

const ACCOUNT_COLUMNS = ['user_id', 'main_user_id', 'sub_user_id'];
/** Deliberately without a key — with a reason. */
const WITHOUT_KEY = new Map([
  ['parts_version_user.user_id', 'Die Zähltrigger schreiben dort auch beim kaskadierten Löschen eines Kontos'],
  ['user_sessions.user_id', 'Aus sess abgeleitet (0170); removeAccount löscht die Sitzungen selbst'],
]);

/** @param {import('../helpers/db').TestDb} db */
async function schemaImage(db) {
  const columns = await db.all(`SELECT table_name, column_name, data_type, is_nullable, column_default
                                  FROM information_schema.columns WHERE table_schema = 'public'
                                 ORDER BY 1, 2`);
  const limits = await db.all(`SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS d
                                    FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`);
  const indexes = await db.all(`SELECT tablename, indexname, indexdef FROM pg_indexes
                                 WHERE schemaname = 'public' ORDER BY 1, 2`);
  return { columns, limits, indexes };
}

test('fresh database', { concurrency: 1, timeout: 180_000 }, async t => {
  const admin = new Client({ connectionString: BASIS });
  try {
    await admin.connect();
  } catch (e) {
    noDb(t, e);
    return;
  }
  await cleanRemainder(admin, 'schema_frisch');
  await admin.query(`DROP DATABASE IF EXISTS ${id(NAME)}`);
  await admin.query(`CREATE DATABASE ${id(NAME)}`);

  const db = testData();
  // The same path as at server start: initSchema only the first time, the
  // migrations always.
  const start = () => db.initSchemaOnce();
  t.after(async () => {
    await db.pool.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${id(NAME)} WITH (FORCE)`).catch(() => {});
    await admin.end().catch(() => {});
  });

  await start();

  await t.test('every account column has a foreign key', async () => {
    const open = await db.all(
      `
      SELECT c.table_name || '.' || c.column_name AS "column"
        FROM information_schema.columns c
        JOIN information_schema.tables tb ON tb.table_name = c.table_name AND tb.table_schema = 'public'
                                         AND tb.table_type = 'BASE TABLE'
       WHERE c.table_schema = 'public' AND c.column_name = ANY($1)
         AND NOT EXISTS (
           SELECT 1 FROM pg_constraint k
            WHERE k.contype = 'f' AND k.conrelid = (quote_ident(c.table_name))::regclass
              AND k.confrelid = 'users'::regclass
              AND (SELECT attname FROM pg_attribute WHERE attrelid = k.conrelid AND attnum = k.conkey[1]) = c.column_name)
       ORDER BY 1`,
      [ACCOUNT_COLUMNS],
    );
    assert.deepEqual(
      open.map(r => r.column).filter(s => !WITHOUT_KEY.has(s)),
      [],
    );
    const all = await db.get(
      `SELECT COUNT(*)::int AS n FROM information_schema.columns
                                WHERE table_schema = 'public' AND column_name = ANY($1)`,
      [ACCOUNT_COLUMNS],
    );
    assert.ok(all.n >= 20, `Only ${all.n} account columns found — does the search still work?`);
  });

  await t.test('an account disappears completely', async () => {
    const uid = (
      await db.get(`INSERT INTO users (username, password_hash, is_active, email_verified)
                                VALUES ('frisch_loeschen', 'x', true, true) RETURNING id`)
    ).id;
    await db.run(
      `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price)
                  VALUES ($1, '3001', 5, 2, 0.12)`,
      [uid],
    );
    await db.run(
      `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity, unit_price)
                  VALUES ($1, 'sw0001', 1, 9.5)`,
      [uid],
    );
    await db.run(`INSERT INTO qr_login_tokens (token, user_id, expires_at) VALUES ('frisch', $1, NOW())`, [uid]);
    // Inventory, so that the counting triggers on parts and sets fire on deletion.
    await db.run(`INSERT INTO parts (user_id, part_number, color_id, source) VALUES ($1, '3001', 5, 'manual')`, [uid]);
    await catalogSet(db, '99073-1', { name: 'Frisch' });
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '99073-1')`, [uid]);
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    for (const tab of ['part_acquisitions', 'minifig_acquisitions', 'qr_login_tokens', 'parts', 'sets'])
      assert.equal(
        (await db.get(`SELECT COUNT(*)::int AS n FROM ${tab} WHERE user_id = $1`, [uid])).n,
        0,
        `${tab} keeps rows of a deleted account`,
      );
  });

  await t.test('deleting searches via an index', async () => {
    const without = await db.all(`
      SELECT k.conrelid::regclass::text AS t FROM pg_constraint k
       WHERE k.contype = 'f' AND k.confrelid = 'users'::regclass
         AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = k.conrelid AND i.indkey[0] = k.conkey[1])
       ORDER BY 1`);
    assert.deepEqual(
      without.map(r => r.t),
      [],
      'Without an index every account deletion scans the whole table',
    );
  });

  await t.test('db/schema-snapshot.sql shows the schema that results', async () => {
    const { schemaText, OUT_FILE: FILE } = require(path.join(ROOT, 'scripts', 'generate', 'schema-snapshot.js'));
    const checkedIn = require('node:fs').readFileSync(FILE, 'utf8');
    assert.equal(
      await schemaText(db),
      checkedIn,
      'db/schema-snapshot.sql is outdated — regenerate: npm run build && npm run schema:snapshot',
    );
  });

  await t.test('a second start changes nothing in the schema', async () => {
    const prior = await schemaImage(db);
    await start();
    assert.deepEqual(await schemaImage(db), prior);
  });

  await t.test('even a forced run does not bring back deleted items', async () => {
    const prior = await schemaImage(db);
    process.env.FORCE_SCHEMA_INIT = '1';
    try {
      await start();
    } finally {
      delete process.env.FORCE_SCHEMA_INIT;
    }
    assert.deepEqual(await schemaImage(db), prior, 'FORCE_SCHEMA_INIT creates columns again that migrations deleted');
  });
});
