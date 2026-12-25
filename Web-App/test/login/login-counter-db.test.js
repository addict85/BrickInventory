/**
 * The login counters live in the database, so every process sees a lock; without a database the
 * process memory still throttles.
 *
 * Counter-checks (measured 10.11.2026, each alone, reverted):
 *   A  in countAttempt() first `throw 0` (only process memory counts) → red:
 *      “a second process sees the lock”
 *   B  in reserve() the catch branch replaced by `throw fehler` → red:
 *      “without a database the memory throttles”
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
const { adminWithFactor } = require('../helpers/admin');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const db = testData();

const NAME = `haerte_${process.pid}`,
  PASS = 'Haerte-Passwort-1';
// The counter cases lock their own name, so the test account stays free to sign in.
const COUNTER = `${NAME}_zaehler`;

test('login counters in the database', { concurrency: 1, timeout: 120_000 }, async t => {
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

  await t.test('login counter: a second process sees the lock', async () => {
    const IP = '203.0.113.7';
    const a = _req('src/account/credentials/loginLimiter.js');
    assert.equal(await a.loginAllowed(IP, COUNTER), null, 'Precondition: free');
    for (let i = 0; i < a.MAX_ATTEMPTS; i++) await a.loginFailed(IP, COUNTER);
    // A freshly loaded module has empty memory, like a second worker process.
    const file = path.join(ROOT, 'dist', 'src', 'account', 'credentials', 'loginLimiter.js');
    delete require.cache[file];
    const b = require(file);
    assert.notEqual(a, b, 'Precondition: two module instances');
    const account = require('../helpers/sources').testArea('account');
    assert.equal((await b.loginAllowed(account, IP, COUNTER))?.code, 'too_many_failed_attempts');
  });

  await t.test('login counter: without a database the memory throttles', async () => {
    const IP = '203.0.113.8';
    const l = _req('src/account/credentials/loginLimiter.js');
    const warn = console.warn;
    console.warn = () => {};
    await db.run('ALTER TABLE rate_limit_attempts RENAME TO rate_limit_attempts_weg');
    try {
      assert.equal(await l.loginAllowed(IP, COUNTER), null, 'a database error locks the sign-in');
      for (let i = 0; i < l.MAX_ATTEMPTS; i++) await l.loginFailed(IP, COUNTER);
      assert.equal(
        (await l.loginAllowed(IP, COUNTER))?.code,
        'too_many_failed_attempts',
        'no brake without a database',
      );
    } finally {
      await db.run('ALTER TABLE rate_limit_attempts_weg RENAME TO rate_limit_attempts');
      console.warn = warn;
    }
  });
  await db.pool.end().catch(() => {});
});
