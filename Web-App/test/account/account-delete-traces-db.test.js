/**
 * A deleted account survives neither in the copies before migrations
 * (pre_migration_*, older ones vor_migration_*) nor with its name in the administration log; old copies and
 * old log lines expire in the cleanup run.
 *
 * Counter-checks (measured 05.11.2026, each alone):
 *   A  delete_account_from_backups() removed from sys_account_delete() (0221) → red:
 *      “the deleted account is in no copy …” (users and sets)
 *   B  the UPDATE on target_name removed in cleanLogOn() → red:
 *      “after the cleanup run the admin log no longer names the name”
 *   C  cleanOldBackupsOn() compares with 3000 instead of `tage` days →
 *      red: “copies older than the deadline disappear in the cleanup run”
 *   D  cleanLogOn() with 3650 instead of 365 days → red: “log rows older than one year disappear in the cleanup run”
 *   Since migration 0117 the function admin_log_cleanup() cleans up (repeated
 *   14.11.2026): there `target_name = target_name` → red like B; 3650 instead of 365 days → red like D.
 *   E  (06.12.2026) without migration 0146 (delete_account_from_backups only knows vor_migration_)
 *      → red: “the deleted account is in no copy …” (the fresh pre_migration_ copy kept it)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const AUTH = require('../helpers/sources').mounting('auth');
const { secureUserData, cleanOldBackupsOn } = _req('db/migrate.js');
const { cleanLogOn } = require('../helpers/sources').testArea('account').log;
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

test('account deletion without traces', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid,
    NAME = `spur_${P}`,
    CHEF = `spur_chef_${P}`,
    PASS = 'Spuren-Passwort-17';
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, CHEF]]);
  /** @param {string} n @param {boolean} admin */
  const put = async (n, admin) =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
    VALUES ($1, $2, $3, $4, true, true) RETURNING id`,
        [n, `${n}@example.org`, await bcrypt.hash(PASS, 4), admin],
      )
    ).id;
  const uid = await put(NAME, false),
    chef = await put(CHEF, true);
  await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1, $2)', [uid, `8${P % 100000}-1`]);
  await db.run(
    `INSERT INTO admin_log (admin_id, target_id, target_name, action)
    VALUES ($1, $2, $3, 'password_set')`,
    [chef, uid, NAME],
  );
  const client = await db.pool.connect();
  let schema;
  try {
    schema = await secureUserData(client, ['probe']);
  } finally {
    client.release();
  }
  t.after(async () => {
    await db.run(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await db.run('DROP SCHEMA IF EXISTS vor_migration_20200101000000000 CASCADE').catch(() => {});
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, chef]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /** @param {string} table @param {string} column */
  const count = async (table, column) =>
    (await db.get(`SELECT count(*)::int n FROM ${schema}.${table} WHERE ${column} = $1`, [uid])).n;
  assert.equal(await count('users', 'id'), 1, 'Precondition: the account is in the copy');
  assert.equal(await count('sets', 'user_id'), 1, 'Precondition: its set is in the copy');

  const session = { userId: uid, username: NAME, destroy: (/** @type {() => void} */ done) => done() };
  const { base } = testServer(_req, { session, t });
  const r = await fetch(`${base}${AUTH}/account`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASS }),
  });
  assert.equal(r.status, 200, await r.clone().text());

  await t.test('the deleted account is in no copy any more', async () => {
    assert.equal(await count('users', 'id'), 0);
    assert.equal(await count('sets', 'user_id'), 0);
    assert.ok(
      (await db.get(`SELECT count(*)::int n FROM ${schema}.users WHERE id = $1`, [chef])).n === 1,
      'other accounts stay',
    );
  });

  await t.test('after the cleanup run the admin log no longer names the name', async () => {
    await cleanLogOn();
    const entry = await db.all('SELECT target_id, target_name FROM admin_log WHERE target_id = $1', [uid]);
    assert.equal(entry.length, 1, 'the row itself stays');
    assert.equal(entry[0].target_name, null);
  });

  await t.test('copies older than the deadline disappear in the cleanup run', async () => {
    await db.run('CREATE SCHEMA vor_migration_20200101000000000');
    await db.run('CREATE TABLE vor_migration_20200101000000000.users (id int)');
    assert.ok((await cleanOldBackupsOn(db)) >= 1);
    const found = (await db.all(`SELECT nspname FROM pg_namespace WHERE nspname ~ '^(pre|vor)_migration_'`)).map(
      row => row.nspname,
    );
    assert.ok(!found.includes('vor_migration_20200101000000000'), found.join(', '));
    assert.ok(found.includes(schema), 'the fresh copy stays');
  });

  await t.test('log rows older than one year disappear in the cleanup run', async () => {
    const previous = (
      await db.get(
        `INSERT INTO admin_log (occurred_at, admin_id, target_id, target_name, action)
      VALUES (NOW() - INTERVAL '400 days', $1, $1, 'alt', 'account_created') RETURNING id`,
        [chef],
      )
    ).id;
    const young = (
      await db.get(
        `INSERT INTO admin_log (occurred_at, admin_id, target_id, target_name, action)
      VALUES (NOW() - INTERVAL '300 days', $1, $1, 'jung', 'account_created') RETURNING id`,
        [chef],
      )
    ).id;
    await cleanLogOn();
    const ids = (await db.all('SELECT id FROM admin_log WHERE id = ANY($1)', [[previous, young]])).map(row => row.id);
    assert.deepEqual(ids, [young]);
  });
});
