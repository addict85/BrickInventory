/**
 * scripts/profile-account.js, the account the nightly Baseline Profile signs in with
 * (android-baseline-profile.yml): seeded into the test database, the real server lets it
 * sign in with a token, as the app does, and its collection fills the main tabs.
 *
 * Counter-checks (measured 30.11.2026, each on its own):
 *   A  the `patternCollection` call removed from the script → red: “sets” (0 instead of 4)
 *   B  `await hashPassword(PROFILE_PASSWORD)` replaced by `'x'` → red: login 401
 *   C  the account inserted with `is_admin` true → red: “the app would stop at a screen before
 *      the tabs” (an administrator must set up a second factor first)
 *   D  the account inserted with `must_change_password` true → red: the same message
 *   E  PROFILE_PASSWORD left out of the test's seed call → red: exit code 1
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const _req = require('./helpers/sources').buildAndRequire();
const { dataOrSkip } = require('./helpers/db');
const { realServer } = require('./helpers/server');

test.after(() =>
  require('./helpers/sources')
    .testData()
    .pool.end()
    .catch(() => {}),
);

const SCRIPT = path.join(__dirname, '..', 'scripts', 'profile-account.js');

/** @param {Record<string, string | undefined>} env */
const seed = env =>
  spawnSync(process.execPath, [SCRIPT], {
    encoding: 'utf8',
    timeout: 60_000,
    // The owner role writes test data (helpers/own-db.js), as the job's own database user does.
    env: { ...process.env, DATABASE_URL: process.env.TEST_DB_OWN_URL || URL_DB, ...env },
  });

test('the seeded account signs in on the real server and sees its sets', { timeout: 180_000 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const user = `profile-${process.pid}`;
  const password = crypto.randomBytes(24).toString('hex');
  const dataKey = crypto.randomBytes(32).toString('base64');
  t.after(() => db.run('DELETE FROM users WHERE username = $1', [user]).catch(() => {}));
  const r = seed({ PROFILE_USER: user, PROFILE_PASSWORD: password, DATA_KEY: dataKey });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);

  const server = await realServer(t, {
    DATABASE_URL: URL_DB,
    DATA_KEY: dataKey,
    SESSION_SECRET: 'profile-account-test-secret-long-enough',
    TRUST_PROXY: 'false',
    ROLE: 'web',
  });
  const login = await fetch(`${server.base}/api/v2/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: user, password }),
  });
  assert.equal(login.status, 200, `${await login.clone().text()}\n${server.log()}`);
  const { token, user: account } = await login.json();
  assert.ok(token, 'the app signs in with a token');
  assert.deepEqual(
    [account.is_admin, !!account.mustChangePassword, !!account.secondFactorRequired],
    [false, false, false],
    'the app would stop at a screen before the tabs',
  );
  const get = (/** @type {string} */ p) => fetch(server.base + p, { headers: { authorization: `Bearer ${token}` } });
  const sets = await get('/api/v2/sets');
  assert.equal(sets.status, 200, await sets.clone().text());
  assert.equal((await sets.json()).sets.length, 4, 'sets');
  for (const [p, field] of [
    ['/api/v2/parts', 'parts'],
    ['/api/v2/minifigs', 'figs'],
  ]) {
    const list = await (await get(p)).json();
    assert.ok(list[field]?.length > 0, `${p} is empty: ${JSON.stringify(list).slice(0, 200)}`);
  }
});

test('without a password from the run the script creates nothing', async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const r = seed({ PROFILE_USER: `profile-none-${process.pid}`, PROFILE_PASSWORD: '' });
  assert.equal(r.status, 1, r.stderr);
  const db = require('./helpers/sources').testData();
  assert.equal(await db.get('SELECT 1 FROM users WHERE username = $1', [`profile-none-${process.pid}`]), undefined);
});
