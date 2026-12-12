/**
 * Every table with an account column (user_id, …_user_id, account_id) is protected after all
 * migrations: row security with at least one policy, or no runtime role without BYPASSRLS may read it
 * (then only SECURITY DEFINER functions and the system roles reach it). Read from pg_catalog of the
 * migrated test database, so a new table without a policy turns this red before it ships.
 *
 * Counter-checks (measured 11.12.2026, each alone):
 *   A  `ALTER TABLE wanted DISABLE ROW LEVEL SECURITY` before the check → red: “every table with an
 *      account column has row security or no runtime role reads it” (wanted named)
 *   B  the policy condition dropped from unprotected() (row security alone counts) → red: “a planted table
 *      without a policy is named”
 *   C  `api_calls` removed from ALLOWED → red: the first test (api_calls named)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip, missingPrecondition } = require('../helpers/db');

/** Tables that stay readable without a policy. Each must still exist and still lack one. */
const ALLOWED = {
  api_calls:
    'quota counters per day and source; account_id 0 counts all accounts, so every request must read the shared row',
};

/** Tables with an account column that a runtime role (login, no superuser, no BYPASSRLS) can read
 * while row security or a policy is missing. @param {any} db */
async function unprotected(db) {
  const rows = await db.all(`
    SELECT c.relname AS table
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE c.relkind IN ('r', 'p')
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                      AND a.attname ~ '(^|_)user_id$|^account_id$')
       AND (NOT c.relrowsecurity OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid))
       AND EXISTS (SELECT 1 FROM pg_roles r
                    WHERE r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls AND r.oid <> c.relowner
                      AND has_database_privilege(r.oid, current_database(), 'CONNECT')
                      AND has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE'))
     ORDER BY 1`);
  return rows.map((/** @type {{ table: string }} */ r) => r.table);
}

test('row security covers the account tables', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  t.after(() =>
    testData()
      .pool.end()
      .catch(() => {}),
  );
  const web = process.env.TEST_DB_WEB_URL;
  if (!web || web === process.env.TEST_DB_SU_URL)
    return missingPrecondition(t, 'roles are only separated under npm test');
  const app = decodeURIComponent(new URL(web).username);

  await t.test('every table with an account column has row security or no runtime role reads it', async () => {
    const found = await unprotected(db);
    assert.deepEqual(
      found.filter(n => !(n in ALLOWED)),
      [],
      'a table with an account column a runtime role reads without a policy',
    );
    assert.deepEqual(
      Object.keys(ALLOWED).filter(n => !found.includes(n)),
      [],
      'an allowed table is protected now or gone: remove it from ALLOWED',
    );
  });

  await t.test('a planted table without a policy is named', async () => {
    const name = `rls_probe_${process.pid}`;
    await db.run(`CREATE TABLE ${name} (user_id integer)`);
    try {
      await db.run(`GRANT SELECT ON ${name} TO "${app.replace(/"/g, '""')}"`);
      assert.ok((await unprotected(db)).includes(name), 'the check misses a readable table without a policy');
      await db.run(`ALTER TABLE ${name} ENABLE ROW LEVEL SECURITY`);
      assert.ok((await unprotected(db)).includes(name), 'row security without a policy counts as protected');
      await db.run(`CREATE POLICY own ON ${name} USING (user_id = 0)`);
      assert.ok(!(await unprotected(db)).includes(name), 'a table with a policy is still named');
    } finally {
      await db.run(`DROP TABLE ${name}`);
    }
  });
});
