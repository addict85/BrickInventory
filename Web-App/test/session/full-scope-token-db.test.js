/**
 * A full-scope token (`voll`, admin rights for an administrator) is never minted by a bare
 * password: the login then gets `app`. With the second factor (code) it gets `voll`, and an
 * admin route still waits for the device's step approval.
 *
 * Counter-checks (measured 30.11.2026, each alone):
 *   A  in POST /auth/login the scope taken from the request unchanged → red: “a bare password
 *      mints only app” (scope voll, the admin list answers 200)
 *   B  tokenScope() always 'app' → red: “with the code the scope is voll”
 *   C  stepProtectionAtEntry() without requireApproval → stays green: the admin guard
 *      itself asks for the step approval (asAdmin / released, measured)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Voll-Passwort-1';

test('a full-scope token needs more than the password', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = ['bare', 'factor'].map(n => `fs_${n}_${process.pid}`);
  const ids = [];
  for (const n of names) {
    await db.run('DELETE FROM users WHERE username = $1', [n]);
    ids.push(
      (
        await db.get(
          `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
           VALUES ($1, $2, $3, true, true, true) RETURNING id`,
          [n, `${n}@example.org`, await bcrypt.hash(PASS, 4)],
        )
      ).id,
    );
  }
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [names]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const secret = await zf.beginSetup(ids[1]);
  assert.ok(Array.isArray(await zf.confirmSetup(ids[1], zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now())))));

  const base = testServer(_req, { t }).base;
  /**
   * @param {string} method
   * @param {string} url
   * @param {{ username: any; password: string; scope: string; }} [body]
   * @param {string} [token]
   */
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  /** @param {string} username */
  const login = async (username, extra = {}) => {
    const r = await call('POST', '/api/v2/auth/login', { username, password: PASS, scope: 'voll', ...extra });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = await db.get(
      'SELECT scope FROM api_tokens WHERE user_id = (SELECT id FROM users WHERE username = $1) ORDER BY created_at DESC LIMIT 1',
      [username],
    );
    return { token: r.body.token, scope: r.body.token_info?.scope, stored: row?.scope };
  };

  await t.test('a bare password mints only app', async () => {
    const r = await login(names[0]);
    assert.deepEqual([r.scope, r.stored], ['app', 'app']);
    const list = await call('GET', '/api/v2/auth/users', undefined, r.token);
    assert.equal(list.status, 403, JSON.stringify(list.body));
  });

  await t.test('with the code the scope is voll, admin routes still wait for the device', async () => {
    const r = await login(names[1], { code: zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now()) + 1) });
    assert.deepEqual([r.scope, r.stored], ['voll', 'voll']);
    const list = await call('GET', '/api/v2/auth/users', undefined, r.token);
    assert.equal(list.status, 403, JSON.stringify(list.body));
    assert.ok(['device_key_missing', 'step_approval_required'].includes(list.body.code), JSON.stringify(list.body));
  });
});
