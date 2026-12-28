/**
 * The „known login“ remembered for 30 days belongs to the browser's device cookie, not to the
 * address, and stores neither the device secret nor the address in plain text.
 *
 * Counter-checks (17.12.2026, each on its own):
 *   A  deviceDigest() returns the secret itself → red: “no plaintext device secret or address”
 *   B  knownDevice() ignores the device and answers for the account → red: “another device is unknown …”
 *   C  loginSucceeded() records the known row without a device too → red: “without a device …”
 *   D  deleteOldCounters() keeps only the old prefix 'login-bekannt|' for 30 days → red: “the daily
 *      cleanup keeps a known device …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();
const limiter = _req('src/account/credentials/loginLimiter.js');

test('known login: bound to the device, stored as a fingerprint', { concurrency: 1 }, async t => {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const name = `bk_${process.pid}`;
  const IP = '203.0.113.77';
  const DEVICE = `bekanntes-geraet-${process.pid}`.padEnd(43, 'x');
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name])).id;
  const cleanUp = () => db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE '%|konto:${uid}'`).catch(() => {});
  t.after(async () => {
    await cleanUp();
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  await limiter.loginSucceeded(IP, name, DEVICE);

  await t.test('no plaintext device secret or address', async () => {
    const lines = await db.all(
      `SELECT key FROM rate_limit_attempts WHERE key LIKE 'login-known-device|%' OR key LIKE 'login-device-success|%'`,
    );
    const mine = lines.filter((/** @type {{ key: string }} */ row) => row.key.endsWith(`|konto:${uid}`));
    assert.equal(mine.length, 2, 'one known row and one success row');
    for (const { key } of mine) {
      assert.ok(!key.includes(DEVICE) && !key.includes('203.0.113'), `Plain text in ${key}`);
    }
  });

  await t.test('known stays known on any address', async () => {
    assert.equal(await limiter.knownLogin(DEVICE, name), true);
  });

  await t.test('another device is unknown, even behind the same address', async () => {
    assert.equal(await limiter.knownLogin(DEVICE.replace(/x$/, 'y'), name), false);
    assert.equal(await limiter.knownLogin(null, name), false);
  });

  await t.test('the daily cleanup keeps a known device for 30 days', async () => {
    await db.run(
      `UPDATE rate_limit_attempts SET first_at = NOW() - interval '2 days', last_at = NOW() - interval '2 days'
        WHERE key LIKE 'login-known-device|%|konto:${uid}'`,
    );
    await limiter.cleanUpLoginCounters();
    assert.equal(await limiter.knownLogin(DEVICE, name), true);
  });

  await t.test('without a device (an app) a success makes nothing known', async () => {
    await cleanUp();
    await limiter.loginSucceeded(IP, name);
    const rows = await db.all(`SELECT key FROM rate_limit_attempts WHERE key LIKE 'login-known-device|%|konto:${uid}'`);
    assert.deepEqual(rows, []);
  });
});
