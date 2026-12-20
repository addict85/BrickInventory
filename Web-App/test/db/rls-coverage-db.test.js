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
 *   D  (17.12.2026) `ALTER TABLE wanted NO FORCE ROW LEVEL SECURITY` before the check → red: “every table
 *      with a policy forces row security …” (wanted named); in the probe `FORCE ROW LEVEL SECURITY` left
 *      out → red: the same test (“a foreign owner passes”: 1 instead of 0)
 *   E  (20.12.2026) `GRANT SELECT ON sign_in_notices TO <the web runtime role>` before the check → red: the first
 *      test (sign_in_notices named); the jobs system role's own grant on it does not count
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
 * while row security or a policy is missing. The jobs system role is a system role without BYPASSRLS
 * (its policies `system_jobs`): it is known by its comment from postgres/app-role.sh. @param {any} db */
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
                      AND shobj_description(r.oid, 'pg_authid') IS DISTINCT FROM 'BrickInventory: Jobs-Systemrolle'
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
      found.filter((/** @type {number} */ n) => !(n in ALLOWED)),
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

  await t.test(
    'every table with a policy forces row security, the database owner passes by its own policy',
    async () => {
      const loose = await db.all(`
      SELECT c.relname AS table FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
         AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
         AND (NOT c.relforcerowsecurity
              OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'database_owner'
                               AND p.polroles = ARRAY['pg_database_owner'::regrole::oid]))
       ORDER BY 1`);
      assert.deepEqual(
        loose.map((/** @type {{ table: string }} */ r) => r.table),
        [],
      );
      // Forced: a role that owns a table but not the database meets the policies like the runtime role.
      const { Client } = require('pg');
      const su = new Client({ connectionString: process.env.TEST_DB_SU_URL });
      await su.connect();
      const name = `rls_force_${process.pid}`;
      const stranger = `${name}_owner`;
      try {
        await su.query(`CREATE ROLE ${stranger} NOLOGIN`);
        await su.query(`CREATE TABLE ${name} (user_id integer); INSERT INTO ${name} VALUES (1)`);
        await su.query(`ALTER TABLE ${name} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY`);
        await su.query(`CREATE POLICY own ON ${name} USING (user_id = row_security_account())`);
        await su.query(`CREATE POLICY database_owner ON ${name} TO pg_database_owner USING (true)`);
        await su.query(`ALTER TABLE ${name} OWNER TO ${stranger}; GRANT SELECT ON ${name} TO PUBLIC`);
        assert.equal((await db.get(`SELECT count(*)::int AS n FROM ${name}`)).n, 1, 'the database owner passes');
        await su.query(`SET ROLE ${stranger}`);
        assert.equal((await su.query(`SELECT count(*)::int AS n FROM ${name}`)).rows[0].n, 0, 'a foreign owner passes');
      } finally {
        await su.query('RESET ROLE');
        await su.query(`DROP TABLE IF EXISTS ${name}`);
        await su.query(`DROP ROLE IF EXISTS ${stranger}`);
        await su.end();
      }
    },
  );
});
