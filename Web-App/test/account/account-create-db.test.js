/**
 * An administrator creates an account with session and admin proof (admin-step-up-db,
 * docs/SECURITY-DESIGN.md), the log records it, and “false” as a string yields no administrator.
 *
 * Counter-checks (measured on 28.10.2026):
 *   A  the session guard removed from POST /users → red: “an account only with a session …”
 *      (200 instead of 401 for the anonymous call)
 *   B  back to `isAdmin ? 1 : 0` instead of strictBool → red: “"false" creates no
 *      administrator”
 *   C  protokolliere(…, 'account_created') removed → red: “the log …”
 * Counter-checks (measured 01.11.2026):
 *   D  migration 0090 renamed to .sql.aus and nameTaken() removed from POST /users → red:
 *      “a name in a different spelling is taken” and “the database rejects …”;
 *      only nameTaken() removed stays green (the index catches it, 409 via asDuplicate)
 *   E  RAISE EXCEPTION in 0090 replaced by RAISE WARNING → red: “migration 0090 aborts …”
 *   F  accountForLogin back to db.get (first hit) → red: “if a name matches two accounts, nobody logs in”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const { buildAndRequire, mounting, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const AUTH = mounting('auth');
const db = testData();
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

const CHEF = `anlage_chef_${process.pid}`,
  PASS = 'richtigesPasswort1';
const NEW = [`anlage_a_${process.pid}`, `anlage_b_${process.pid}`, `anlage_c_${process.pid}`];

test('create account', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[CHEF, ...NEW]]);
  await db.run(
    'INSERT INTO users (username,password_hash,is_admin,is_active,email_verified) VALUES ($1,$2,true,true,true)',
    [CHEF, await bcrypt.hash(PASS, 4)],
  );

  const app = express();
  app.use(express.json());
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false }));
  app.use(AUTH, require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  const srv = app.listen(0);
  const basis = `http://localhost:${srv.address().port}`;
  t.after(async () => {
    srv.close();
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[CHEF, ...NEW]]);
    await db.pool.end().catch(() => {});
  });
  /** @param {string} route @param {unknown} body @param {string} [cookie] */
  const callFn = async (route, body, cookie) => {
    const r = await fetch(basis + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
    return {
      status: r.status,
      cookie: r.headers.get('set-cookie'),
      body: await r.json().catch(() => /** @type {null} */ (null)),
    };
  };
  const a = await callFn(AUTH + '/login', { username: CHEF, password: PASS, without_token: true });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const cookie = (a.cookie ?? assert.fail('no session cookie')).split(';')[0];
  /** @param {string} n */
  const account = n => db.get('SELECT id, is_admin FROM users WHERE username = $1', [n]);

  await t.test('an account only with a session and the admin proof (admin-step-up-db)', async () => {
    const anonymous = await callFn(AUTH + '/users', { username: NEW[0], password: 'einPasswort123' });
    assert.equal(anonymous.status, 401, JSON.stringify(anonymous.body));
    assert.equal(await account(NEW[0]), undefined, 'created without a session');
    const body = { username: NEW[0], password: 'einPasswort123', admin_password: PASS };
    const r = await callFn(AUTH + '/users', body, cookie);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(await account(NEW[0]), 'the account exists');
  });

  await t.test('"false" creates no admin', async () => {
    const r = await callFn(
      AUTH + '/users',
      { username: NEW[1], password: 'einPasswort123', isAdmin: 'false', admin_password: PASS },
      cookie,
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(Number((await account(NEW[1])).is_admin), 0);
  });

  await t.test('the web UI creates an admin with is_admin, and the log records both', async () => {
    const r = await callFn(
      AUTH + '/users',
      { username: NEW[2], password: 'einPasswort123', is_admin: true, admin_password: PASS },
      cookie,
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const k = await account(NEW[2]);
    assert.equal(Number(k.is_admin), 1, 'the checkbox „Admin“ has no effect');
    const p = (await db.all('SELECT action FROM admin_log WHERE target_id = $1 ORDER BY id', [k.id])).map(
      row => row.action,
    );
    assert.deepEqual(p, ['account_created', 'admin_appointed'], 'the log does not record the creation');
  });

  await t.test('a name in a different spelling is taken', async () => {
    const r = await callFn(
      AUTH + '/users',
      { username: NEW[1].toUpperCase(), password: 'einPasswort123', admin_password: PASS },
      cookie,
    );
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.code, 'username_taken');
    const n = await db.get('SELECT COUNT(*)::int AS n FROM users WHERE lower(username) = lower($1)', [NEW[1]]);
    assert.equal(n.n, 1);
  });

  await t.test('the database rejects names that only differ in spelling', async () => {
    await assert.rejects(
      db.run('INSERT INTO users (username, password_hash) VALUES ($1, $2)', [NEW[2].toUpperCase(), 'x']),
      (/** @type {any} */ e) => e.code === '23505',
    );
  });

  await t.test('migration 0090 aborts on duplicates with the names instead of changing data', async () => {
    const sql = require('node:fs').readFileSync(
      path.join(ROOT, 'db/migrations/0090-benutzername-ohne-gross-klein.sql'),
      'utf8',
    );
    const k = await db.pool.connect();
    try {
      await k.query('BEGIN');
      await k.query('DROP INDEX users_username_lower');
      await k.query('INSERT INTO users (username, password_hash) VALUES ($1, $2)', [NEW[2].toUpperCase(), 'x']);
      await assert.rejects(
        k.query(sql),
        (/** @type {any} */ e) => e.message.includes(NEW[2]) && e.message.includes(NEW[2].toUpperCase()),
      );
    } finally {
      await k.query('ROLLBACK');
      k.release();
    }
  });

  await t.test('if a name matches two accounts, nobody logs in', async st => {
    const oldName = `alt_${process.pid}@example.org`;
    await db.run('DELETE FROM users WHERE username = $1 OR lower(email) = lower($1)', [oldName]);
    st.after(() => db.run('DELETE FROM users WHERE username = $1 OR lower(email) = lower($1)', [oldName]));
    const h = await bcrypt.hash(PASS, 4);
    // Legacy stock: a name with @ (forbidden today) equal to the address of another account.
    await db.run('INSERT INTO users (username,password_hash,is_active,email_verified) VALUES ($1,$2,true,true)', [
      oldName,
      h,
    ]);
    await db.run(
      'INSERT INTO users (username,email,password_hash,is_active,email_verified) VALUES ($1,$2,$3,true,true)',
      [`alt2_${process.pid}`, oldName, h],
    );
    const r = await callFn(AUTH + '/login', { username: oldName, password: PASS });
    assert.equal(r.status, 401, JSON.stringify(r.body));
  });
});
