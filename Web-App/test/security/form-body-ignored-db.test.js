/**
 * The API reads JSON bodies only. A form body (application/x-www-form-urlencoded) is what a foreign page can send
 * cross-site without a CORS preflight, and nested keys (`a[b]=1`) used to turn into objects; neither reaches a route.
 *
 * Counter-checks (20.12.2026, not yet run; each alone):
 *   A  express.urlencoded({ extended: true }) back into readBody → red: “a form body does not sign in” (401
 *      wrong password instead of 400: the form fields reached the login)
 *   B  express.urlencoded({ extended: false }) instead → red: the same test
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';
process.env.APP_BASE_URL = 'https://lego.test';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();

const NAME = `formbody_${process.pid}`;

test('a form body reaches no route', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(async () => {
    await db.run("DELETE FROM rate_limit_attempts WHERE key LIKE 'login%'").catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const base = testServer(_req, { t }).base;
  /** @param {string} type @param {string} body */
  const login = async (type, body) => {
    const r = await fetch(`${base}/api/v2/auth/login`, { method: 'POST', headers: { 'content-type': type }, body });
    return r.status;
  };

  await t.test('the same fields as JSON reach the login (wrong password)', async () => {
    const status = await login(
      'application/json',
      JSON.stringify({ username: NAME, password: 'Falsch-Passwort-1', without_token: true }),
    );
    assert.equal(status, 401);
  });

  await t.test('a form body does not sign in', async () => {
    assert.equal(
      await login(
        'application/x-www-form-urlencoded',
        `username=${NAME}&password=Falsch-Passwort-1&without_token=true`,
      ),
      400,
    );
    assert.equal(await login('application/x-www-form-urlencoded', `username[toString]=x&password[0]=y`), 400);
  });
});
