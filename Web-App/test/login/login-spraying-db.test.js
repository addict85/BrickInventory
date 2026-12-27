/**
 * Password spraying: per address a limit applies across ALL names, not only
 * five attempts per account. And expired counters disappear again.
 *
 * Counter-checks (measured on 28.10.2026):
 *   A  the reservation of the address key removed in loginAllowed →
 *      red: “after 30 failed attempts against different names …”
 *   B  cleanUpLoginCounters() deletes nothing (`AND FALSE`) → red:
 *      “expired counters are deleted …”
 *
 * A flood of foreign failed attempts does not lock the owner out on his known device
 * (behind a proxy everybody shares one address); "known" is the browser's device cookie, so a
 * stranger behind the same address still meets the account's brake.
 * Counter-checks:
 *   C  (13.11.2026) in loginAllowed `known ||` before the total lock deleted →
 *      red: “known: signed in despite a locked address”
 *   D  (17.12.2026) knownDevice() again true for the address alone (device ignored) → red: “a stranger
 *      behind the same address …” (signed in past the account's brake)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

const NAME = `spray_${process.pid}`;
const IP = '203.0.113.77';

test('limit per address across all names', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified)
    VALUES ($1, $2, true, true) RETURNING id`,
      [NAME, bcrypt.hashSync('richtig-geheim', 4)],
    )
  ).id;
  const cleanUp = () =>
    db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE $1 OR key LIKE 'probe-alt|%' OR key = 'probe-neu|x'`, [
      `%${IP}%`,
    ]);
  await cleanUp();
  t.after(async () => {
    await cleanUp();
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE $1`, [`%konto:${uid}`]);
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { checkCredentials } = _req('src/account/login/loginCheck.js');
  const lim = _req('src/account/credentials/loginLimiter.js');

  await t.test('after 30 failed attempts against different names the address is locked', async () => {
    const request = { ip: IP, socket: {}, headers: {} };
    for (let i = 0; i < lim.MAX_PER_ADDRESS; i++) {
      const r = await checkCredentials(request, `${NAME}_gibtsnicht_${i}`, 'falsch');
      assert.equal(r.refusal?.kind, 'not_signed_in', `Attempt ${i + 1}`);
    }
    const r = await checkCredentials(request, NAME, 'richtig-geheim');
    assert.equal(r.refusal?.kind, 'too_many');
  });

  const DEVICE = `spray-geraet-${process.pid}`.padEnd(43, 'x');
  await t.test('whoever has already logged in on this device gets in despite the locked address', async () => {
    const request = { ip: IP, device: DEVICE };
    await lim.loginSucceeded(IP, NAME, DEVICE);
    const r = await checkCredentials(request, NAME, 'richtig-geheim');
    assert.equal(r.ok, true, `known: signed in despite a locked address (${JSON.stringify(r.refusal)})`);
    assert.equal(
      (await checkCredentials(request, `${NAME}_gibtsnicht_x`, 'falsch')).refusal?.kind,
      'too_many',
      'another name stays locked',
    );
    for (let i = 0; i < lim.MAX_ATTEMPTS; i++) await checkCredentials(request, NAME, 'falsch');
    assert.equal(
      (await checkCredentials(request, NAME, 'richtig-geheim')).refusal?.kind,
      'too_many',
      'the lock per address and account stays',
    );
  });

  await t.test('a stranger behind the same address meets the account brake, the owner device does not', async () => {
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE $1`, [`%${IP}%`]);
    // The owner signed in behind this address; then many failures from elsewhere: a long account brake.
    await lim.loginSucceeded(IP, NAME, DEVICE);
    await db.run(
      `INSERT INTO rate_limit_attempts (key, count, first_at, last_at) VALUES ($1, 12, NOW(), NOW())
       ON CONFLICT (key) DO UPDATE SET count = 12, first_at = NOW(), last_at = NOW()`,
      [`login-name|konto:${uid}`],
    );
    const stranger = await checkCredentials({ ip: IP }, NAME, 'richtig-geheim');
    assert.notEqual(stranger.ok, true, 'a stranger behind the same address signed in past the account brake');
    const own = await checkCredentials({ ip: IP, device: DEVICE }, NAME, 'richtig-geheim');
    assert.equal(own.ok, true, `the owner's device is known (${JSON.stringify(own.refusal)})`);
  });

  await t.test('expired counters are deleted, fresh ones stay', async () => {
    await db.run(`INSERT INTO rate_limit_attempts (key, count, first_at, last_at) VALUES
      ('probe-alt|1', 3, NOW() - interval '3 days', NOW() - interval '2 days'),
      ('probe-neu|x', 1, NOW(), NOW())`);
    await lim.cleanUpLoginCounters();
    const found = (await db.all(`SELECT key FROM rate_limit_attempts WHERE key IN ('probe-alt|1','probe-neu|x')`)).map(
      row => row.key,
    );
    assert.deepEqual(found, ['probe-neu|x']);
  });
});
