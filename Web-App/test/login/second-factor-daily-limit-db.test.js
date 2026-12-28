/**
 * Over 24 h all wrong codes of an account count in the database; from the
 * 20th on no one-time code applies any more, only a recovery code or passkey, and
 * the owner immediately gets a mail. The test clears the other locks before
 * every attempt so that only the daily limit takes effect.
 *
 * Counter-checks (measured 13.11.2026, each on its own):
 *   A  factorCodeLocked() always delivers false → red: “above the limit
 *      even a correct one-time code does not apply”
 *   B  in checkCredentials() the call notifyInBackground(…,
 *      'second_factor_locked') deleted → red: “the owner learns of it
 *      immediately, once”
 *   C  checkCode() checks nothing at all with withOneTimeCode=false (return
 *      null before the recovery codes) → red: “a recovery code
 *      still applies”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
/** @type {{ an: string, kind: string }[]} */
const mails = [];
require('../helpers/sources').replaceServices('mail', {
  mailConfigured: async () => true,
  mailAccountNotice: async (/** @type {string} */ an, /** @type {string} */ _name, /** @type {string} */ kind) => {
    mails.push({ an, kind });
    return { success: true };
  },
});
const { accessOrSkip } = require('../helpers/db');
const { until } = require('../helpers/time');
const zf = _req('src/factors/secondFactor.js');
const lim = _req('src/account/credentials/loginLimiter.js');
const { checkCredentials } = _req('src/account/login/loginCheck.js');
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
const PASS = 'Tagesschranke-Passwort-1';
const IP = '198.51.100.44';

test('daily limit for second-factor codes at login', { concurrency: 1, timeout: 120_000 }, async t => {
  const db = await accessOrSkip(t, _req);
  if (!db) return;
  const NAME = `zfschranke_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, $3, true, true) RETURNING id`,
      [NAME, `${NAME}@example.org`, bcrypt.hashSync(PASS, 4)],
    )
  ).id;
  // The address counters carry only its HMAC (loginLimiter.ts), computed here the same way.
  const ipDigest = _req('src/infra/secret.js').searchValue(
    'anmeldeadresse',
    _req('src/infra/throttleAddress.js').throttleAddress(IP),
  );
  const lockEmpty = () =>
    db.run(`DELETE FROM rate_limit_attempts WHERE (key LIKE 'login%' AND key LIKE $1) OR key LIKE $2`, [
      `%konto:${uid}`,
      `%${ipDigest}%`,
    ]);
  t.after(async () => {
    await lockEmpty();
    await db.run('DELETE FROM rate_limit_attempts WHERE key = $1', [`faktor-anmeldung-konto|${uid}`]);
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });

  const secret = await zf.beginSetup(uid);
  const key = zf.fromBase32(secret);
  // Setup takes the previous step so the current one stays unused for the sign-in below; just before a
  // 30-s boundary that step would fall out of the window (CI red once), so wait for the next step.
  const msLeft = 30_000 - (Date.now() % 30_000);
  if (msLeft < 5_000) await new Promise(r => setTimeout(r, msLeft + 100));
  const codes = await zf.confirmSetup(uid, zf.hotp(key, zf.timeStep(Date.now()) - 1));
  assert.equal(codes?.length, 10, 'setup');
  const s = zf.timeStep(Date.now());
  const valid = [-1, 0, 1].map(v => zf.hotp(key, s + v));
  const WRONG = ['000000', '111111', '222222', '333333'].find(c => !valid.includes(c));
  assert.ok(WRONG, 'a code outside the window exists');

  /** @param {string} code */
  const signIn = async code => {
    await lockEmpty();
    return checkCredentials({ ip: IP }, NAME, PASS, code);
  };

  await t.test('up to the limit: wrong code', async () => {
    for (let i = 1; i < lim.MAX_FACTOR_LOGIN_PER_ACCOUNT; i++) {
      const r = await signIn(WRONG);
      assert.equal(r.refusal?.code, 'credentials_or_code_invalid', `attempt ${i}`);
    }
    // The refusal stays the generic one: a reply of its own would confirm the password.
    const r = await signIn(WRONG);
    assert.equal(r.refusal?.code, 'credentials_or_code_invalid', 'the 20th wrong code reaches the limit');
    assert.equal(r.refusal?.secondFactor, true, 'the code field stays open');
    const row = await db.get('SELECT count FROM rate_limit_attempts WHERE key = $1', [`faktor-anmeldung-konto|${uid}`]);
    assert.equal(Number(row?.count), lim.MAX_FACTOR_LOGIN_PER_ACCOUNT, 'counted in the database');
  });

  await t.test('the owner learns of it immediately, once', async () => {
    // notifyInBackground sends without await; only a second look shows that it stays at one mail.
    await until(() => mails.some(m => m.kind === 'second_factor_locked'));
    await signIn(WRONG);
    assert.deepEqual(
      mails.filter(m => m.kind === 'second_factor_locked'),
      [{ an: `${NAME}@example.org`, kind: 'second_factor_locked' }],
    );
  });

  await t.test('above the limit even a correct one-time code does not apply', async () => {
    const r = await signIn(zf.hotp(key, zf.timeStep(Date.now())));
    assert.equal(r.ok, false, 'correct one-time code accepted above the limit');
    assert.equal(r.refusal?.code, 'credentials_or_code_invalid');
  });

  await t.test('a recovery code still applies', async () => {
    const r = await signIn(codes[0]);
    assert.equal(r.ok, true, JSON.stringify(r.refusal));
  });
});
