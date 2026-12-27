/**
 * The roles of a load test go with its run, also when migrations of another database on the same server have
 * granted them rights meanwhile: the run must not fail over them, nor take rights in a database that is not its own.
 *
 * Counter-checks (each alone):
 *   A  dropRole() rethrowing 2BP01 as well → red: “rights in another database” (the run fails at its end)
 *   B  the search for roles left behind taken out of dropRoles() → red: same test at “gone with the next run”
 *   C  rolesFor() without the hash → red: “two databases never share a role”
 *
 * @superuser: creates and drops roles and a second database.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { accessOrSkip } = require('../helpers/db');
const { Client } = require('pg');
const { rolesFor, dropRoles } = require('../../scripts/ops/loadtest-db');

test('two databases never share a role', () => {
  const long = 'postgres://x@localhost/a_name_longer_than_a_role_name_can_carry_along_';
  assert.notEqual(rolesFor(`${long}1`).app.name, rolesFor(`${long}2`).app.name);
  // PostgreSQL would cut a longer name silently.
  assert.ok(rolesFor(long).systemjobs.name.length <= 63);
});

test('rights in another database do not break the clean-up', async t => {
  if (!(await accessOrSkip(t, _req, { runMigrate: false }))) return;
  const url = String(process.env.DATABASE_URL);
  const foreign = `ltr_${process.pid}`;
  const roles = rolesFor(url);
  const names = [
    ...['app', 'own', 'system', 'systemweb', 'systemjobs', 'jobs'].map(k => /** @type {any} */ (roles)[k].name),
    roles.read,
  ];
  const admin = new Client({ connectionString: url });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${foreign}`);
  const elsewhere = new Client({
    connectionString: Object.assign(new URL(url), { pathname: `/${foreign}` }).toString(),
  });
  await elsewhere.connect();
  t.after(async () => {
    await elsewhere.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${foreign}`);
    for (const n of names) await admin.query(`DROP ROLE IF EXISTS "${n}"`);
    await admin.end();
  });
  const present = async () =>
    (await admin.query('SELECT rolname AS name, rolcanlogin AS login FROM pg_roles WHERE rolname = ANY($1)', [names]))
      .rows;

  for (const n of names) await admin.query(`CREATE ROLE "${n}" LOGIN`);
  await elsewhere.query(`CREATE TABLE t (id int); GRANT SELECT ON t TO "${roles.app.name}"`);
  await dropRoles(url, roles);
  assert.deepEqual(await present(), [{ name: roles.app.name, login: false }], 'rights in another database');
  const { rows } = await elsewhere.query(`SELECT has_table_privilege($1, 't', 'SELECT') AS kept`, [roles.app.name]);
  assert.equal(rows[0].kept, true, 'the other database keeps its rights');

  await elsewhere.query('DROP TABLE t');
  const later = rolesFor(url.replace(/([^/]+)$/, '$1_later'));
  for (const k of ['app', 'own', 'system', 'systemweb', 'systemjobs', 'jobs'])
    await admin.query(`CREATE ROLE "${/** @type {any} */ (later)[k].name}"`);
  await admin.query(`CREATE ROLE "${later.read}"`);
  await dropRoles(url, later);
  assert.deepEqual(await present(), [], 'gone with the next run');
});
