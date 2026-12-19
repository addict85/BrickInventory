/**
 * No password oracle at a login with a second factor: without a code, an account with a factor
 * answers the same whether the password was right or wrong, and an unknown name answers like such
 * an account; with a code, a wrong password and a wrong code read alike. The attempt counts either
 * way, so the lock tells nothing either. An account without a factor and a wrong password answers
 * like an unknown name, so the answer does not tell which names lack a factor.
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   A  askForCode() skipped (password first, as before) → red: “without a code, right and wrong
 *      password answer alike”, “an unknown name …” and “the owner still gets in …”
 *   B  unknown names left out of the askForCode() branch → red: “an unknown name answers like an
 *      account with a factor”
 *   C  checkSecondFactor() answering second_factor_wrong again → red: “with a code, a wrong password
 *      and a wrong code answer alike”
 *   D  askForCode() releasing the slot (giveLoginSpaceFree) when the password fits → red: “the lock
 *      does not tell a right password from a wrong one”
 *   E  the code checked (and consumed) before the password → red: “a wrong password does not use up
 *      the code” and “the owner still gets in …”
 *   F  checkPassword() answering credentials_invalid again without a code → red: “without a factor,
 *      a wrong password answers like an unknown name”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';
process.env.APP_BASE_URL = 'https://lego.test';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const { decrypt } = _req('src/infra/secret.js');
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
const PASS = 'Orakel-Passwort-1';
const P = process.pid;

test('no password oracle at a login with a second factor', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = ['factor', 'plain', 'lock'].map(n => `or_${n}_${P}`);
  const UNKNOWN = `or_niemand_${P}`;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  /** User ids, as the database returns them. @type {number[]} */
  const ids = [];
  for (const n of names)
    ids.push(
      (
        await db.get(
          `INSERT INTO users (username, email, password_hash, is_active, email_verified)
           VALUES ($1, $2, $3, true, true) RETURNING id`,
          [n, `${n}@example.org`, await bcrypt.hash(PASS, 4)],
        )
      ).id,
    );
  const counters = () => db.run("DELETE FROM rate_limit_attempts WHERE key LIKE 'login%' OR key LIKE 'faktor%'");
  t.after(async () => {
    await counters().catch(() => {});
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  for (const uid of [ids[0], ids[2]]) {
    await zf.beginSetup(uid);
    assert.ok(Array.isArray(await zf.confirmSetup(uid, await totp(uid, 0))), 'Precondition: factor active');
  }
  const anonymous = testServer(_req, { t }).base;
  /** @param {string} username @param {string} password @param {string} [code] */
  const login = async (username, password, code) => {
    const r = await fetch(`${anonymous}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password, without_token: true, ...(code ? { code } : {}) }),
    });
    const body = await r.json();
    // The sentence follows the code; compared is everything a client can branch on.
    return { status: r.status, code: body.code, second_factor: body.second_factor, passkey: body.passkey };
  };

  await t.test('without a code, right and wrong password answer alike', async () => {
    await counters();
    const right = await login(names[0], PASS);
    const wrong = await login(names[0], 'falsch-falsch-1');
    assert.deepEqual(right, { status: 401, code: 'second_factor_required', second_factor: true, passkey: true });
    assert.deepEqual(wrong, right);
  });

  await t.test('an unknown name answers like an account with a factor', async () => {
    await counters();
    assert.deepEqual(await login(UNKNOWN, PASS), await login(names[0], PASS));
  });

  await t.test('with a code, a wrong password and a wrong code answer alike', async () => {
    await counters();
    const wrongPassword = await login(names[0], 'falsch-falsch-1', await totp(ids[0], 1));
    const wrongCode = await login(names[0], PASS, '000000');
    const unknown = await login(UNKNOWN, PASS, '000000');
    assert.deepEqual(wrongCode, {
      status: 401,
      code: 'credentials_or_code_invalid',
      second_factor: true,
      passkey: true,
    });
    assert.deepEqual(wrongPassword, wrongCode);
    assert.deepEqual(unknown, wrongCode);
  });

  await t.test('a wrong password does not use up the code', async () => {
    await counters();
    const code = await totp(ids[0], 1);
    assert.equal((await login(names[0], 'falsch-falsch-1', code)).status, 401);
    assert.equal((await login(names[0], PASS, code)).status, 200, 'the code still applies with the password');
  });

  await t.test('the lock does not tell a right password from a wrong one', async () => {
    /** @param {string} password */
    const locksAfter = async password => {
      await counters();
      for (let i = 0; i < 5; i++) await login(names[2], password);
      return (await login(names[2], password)).status;
    };
    assert.equal(await locksAfter(PASS), 429, 'right password without a code: counted');
    assert.equal(await locksAfter('falsch-falsch-1'), 429, 'wrong password without a code: counted');
  });

  await t.test('the owner still gets in: first the password, then the code', async () => {
    await counters();
    assert.equal((await login(names[2], PASS)).code, 'second_factor_required');
    assert.equal((await login(names[2], PASS, await totp(ids[2], 1))).status, 200);
  });

  await t.test('without a factor, a wrong password answers like an unknown name', async () => {
    await counters();
    const wrong = await login(names[1], 'falsch-falsch-1');
    assert.deepEqual(wrong, await login(UNKNOWN, 'falsch-falsch-1'));
    assert.equal(wrong.code, 'second_factor_required');
    assert.equal((await login(names[1], PASS)).status, 200, 'the right password without a code still signs in');
  });
});

/** A code of the step `offset` steps away.
 * @param {number} uid
 * @param {number} offset
 */
async function totp(uid, offset) {
  const r = await db.get('SELECT secret FROM second_factor WHERE user_id = $1', [uid]);
  return zf.hotp(zf.fromBase32(decrypt(r.secret, zf.secondFactorContext(uid))), zf.timeStep(Date.now()) + offset);
}
