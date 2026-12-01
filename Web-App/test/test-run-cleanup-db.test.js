/**
 * The cleanup of scripts/test-run.js removes the roles of a run even when another database
 * still grants them something: migrations grant catalog tables to every web system role on the
 * server, so a shared test server named our roles in foreign databases and DROP ROLE failed
 * („cannot be dropped because some objects depend on it“).
 *
 * Counter-check (measured 01.12.2026): dropOwned() call removed from cleanUp() → red: “the role
 * with a grant in another database is gone”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { missingPrecondition } = require('./helpers/db');
const { cleanUp } = require(path.join(ROOT, 'scripts', 'test-run.js'));

test('cleanup drops a role that holds a grant in another database', async t => {
  const basis = process.env.TEST_DB_BASIS || process.env.TEST_DATABASE_URL || '';
  if (!basis) return missingPrecondition(t, 'no test DB (TEST_DATABASE_URL)');
  const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
  const admin = new Client({ connectionString: basis });
  await admin.connect();
  const stem = `cleanup_probe_${process.pid}`;
  const role = `${stem}_role`;
  const table = `${stem}_table`;
  t.after(async () => {
    await admin.query(`DROP TABLE IF EXISTS ${table}`).catch(() => {});
    await admin.query(`DROP ROLE IF EXISTS ${role}`).catch(() => {});
    await admin.end();
  });
  const { rolsuper } = (await admin.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user')).rows[0];
  if (!rolsuper) return missingPrecondition(t, 'the basis of the test DB is no superuser');

  await admin.query(`CREATE ROLE ${role}`);
  // The basis database is not the template's: the grant stands in a foreign database.
  await admin.query(`CREATE TABLE ${table} (x int)`);
  await admin.query(`GRANT SELECT ON ${table} TO ${role}`);

  const warn = console.warn;
  console.warn = () => {};
  try {
    await cleanUp(admin, basis, stem);
  } finally {
    console.warn = warn;
  }
  const left = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  assert.equal(left.rowCount, 0, 'the role with a grant in another database is gone');
  const kept = await admin.query('SELECT 1 FROM pg_class WHERE relname = $1', [table]);
  assert.equal(kept.rowCount, 1, 'the foreign table itself stays');
});
