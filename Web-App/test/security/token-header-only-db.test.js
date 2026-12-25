/**
 * A bearer token only counts in the Authorization header; in the address bar it would land in logs
 * and the browser history.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the auth middleware also reads `req.query.token` → red: “a token only counts in the header …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { adminWithFactor } = require('../helpers/admin');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const db = testData();

const NAME = `haerte_${process.pid}`,
  PASS = 'Haerte-Passwort-1';

test('bearer token transport', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const cleanUp = async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, `${NAME}_v`]]);
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', ['%203.0.113.%']);
  };
  await cleanUp();
  /** @param {string} n @param {boolean} admin */
  const create = async (n, admin) =>
    (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified, is_admin) VALUES ($1,$2,true,true,$3) RETURNING id`,
        [n, bcrypt.hashSync(PASS, 4), admin],
      )
    ).id;
  await create(NAME, false);
  const adminUser = await create(`${NAME}_v`, true);
  await adminWithFactor(_req, adminUser);
  t.after(async () => {
    await cleanUp().catch(() => {});
  });

  await t.test('a token only counts in the header, not in the address bar', async () => {
    const { base } = testServer(_req, { session: {}, t });
    const login = await fetch(`${base}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: NAME, password: PASS }),
    });
    const { token } = await login.json();
    assert.ok(token, 'Precondition: a token');
    assert.equal((await fetch(`${base}/api/v2/stats`, { headers: { authorization: `Bearer ${token}` } })).status, 200);
    assert.equal((await fetch(`${base}/api/v2/stats?token=${token}`)).status, 401);
    assert.equal((await fetch(`${base}/api/v2/stats?access_token=${token}`)).status, 401);
  });
  await db.pool.end().catch(() => {});
});
