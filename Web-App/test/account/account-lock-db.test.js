/**
 * "This wasn't me – lock the account": the notice mails after a password change and after the
 * second factor was turned off carry a one-time link. Redeeming it ends every session, token
 * and passkey and makes the password unknown, so only "forgot password" opens the account.
 *
 * Counter-checks (measured 30.11.2026, each alone):
 *   A  in lockByLink() (src/account/admin/adminActions.ts) endAccesses() left out → red: “the link
 *      locks the account and applies once” (the token from before still answers /auth/me)
 *   B  setPasswordHash() left out there → red: the same (the new password still signs in)
 *   C  the countAttempt() check in lockTokenAccount() left out → red: the same (second redeem 200)
 *   D  the signature check replaced by `sig.length > 0` → red: “a forged link locks nothing”
 *   E  LOCK_LINK in src/account/accountNotice.ts only for password_changed → red: “the mail
 *      after turning off the second factor carries the link”
 *   F  the lock-link case in deleteOldCounters() (src/throttle/repository/attempts.ts) left out
 *      → red: “the used link stays used after the daily counter cleanup” (second redeem 200)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { environment, testData, buildAndRequire, replaceServices } = require('../helpers/sources');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung' });
environment({ APP_BASE_URL: 'https://inventar.example.org' });

const ROOT = path.join(__dirname, '..', '..');
/** @type {{ to: string, kind: string, lockToken?: string }[]} */
const notices = [];
replaceServices('mail', {
  mailConfigured: async () => true,
  mailAccountNotice: async (
    /** @type {string} */ to,
    /** @type {string} */ _name,
    /** @type {string} */ kind,
    /** @type {import('../helpers/mail-fake').NoticeDetails | undefined} */ o,
  ) => {
    notices.push({ to, kind, lockToken: o?.lockToken });
    return { success: true };
  },
});

const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { until } = require('../helpers/time');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Sperren-Passwort-1',
  NEW = 'Sperren-Passwort-2';

test('“This wasn’t me” locks the account', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `sperren_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
       VALUES ($1, $2, $3, true, true) RETURNING id`,
      [NAME, `${NAME}@example.org`, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const anonymous = testServer(_req, { t }).base;
  /**
   * @param {string} b
   * @param {string} method
   * @param {string} route
   * @param {unknown} [body]
   * @param {string} [token]
   */
  const call = async (b, method, route, body, token) => {
    const r = await fetch(`${b}/api/v2${route}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const signedIn = async () => {
    const v = (await db.get('SELECT session_version FROM users WHERE id = $1', [uid])).session_version;
    return testServer(_req, { session: { userId: uid, username: NAME, sessionVersion: v }, t }).base;
  };
  /** @param {string} kind */
  const mail = async kind => {
    await until(() => notices.some(n => n.kind === kind), 2000);
    return notices.find(n => n.kind === kind);
  };
  /** @param {string} password */
  const login = password => call(anonymous, 'POST', '/auth/login', { username: NAME, password, label: 'Probe' });

  let link = '';
  await t.test('the mail after a password change carries the link', async () => {
    const r = await call(await signedIn(), 'POST', '/auth/change-password', { newPassword: NEW, current: PASS });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    link = (await mail('password_changed'))?.lockToken ?? '';
    assert.match(link, /^\d+\.\d+\.[0-9a-f]{16,}$/);
  });

  await t.test('a forged link locks nothing', async () => {
    // A later deadline under the same signature: the signature covers the deadline too.
    const [, until_, sig] = link.split('.');
    const r = await call(anonymous, 'POST', '/auth/lock-account', { token: `${uid}.${Number(until_) + 1}.${sig}` });
    assert.deepEqual([r.status, r.body.code], [409, 'cancel_link_invalid']);
    assert.equal((await login(NEW)).status, 200, 'the account still works');
  });

  await t.test('the link locks the account and applies once', async () => {
    const token = (await login(NEW)).body.token;
    assert.ok(token);
    await db.run(`INSERT INTO passkeys (user_id, credential_id, public_key, name) VALUES ($1, $2, '\\x00', 'x')`, [
      uid,
      `sperren-${process.pid}`,
    ]);
    const r = await call(anonymous, 'POST', '/auth/lock-account', { token: link });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await call(anonymous, 'GET', '/auth/me', undefined, token)).status, 401, 'the token still applies');
    assert.equal((await login(NEW)).status, 401, 'the new password still signs in');
    assert.equal((await login(PASS)).status, 401, 'the old password signs in');
    assert.equal((await db.get('SELECT count(*)::int AS n FROM passkeys WHERE user_id = $1', [uid])).n, 0);
    const log = await db.all("SELECT 1 FROM admin_log WHERE target_id = $1 AND action = 'account_locked'", [uid]);
    assert.equal(log.length, 1, 'a trace in the management log');
    assert.ok(await mail('account_locked'), 'the owner learns how to get back in');
    const again = await call(anonymous, 'POST', '/auth/lock-account', { token: link });
    assert.deepEqual([again.status, again.body.code], [409, 'cancel_link_invalid'], '… applies once');
  });

  await t.test('the used link stays used after the daily counter cleanup', async () => {
    // Two days later the cleanup removes ordinary counters; the link itself lives seven days.
    await db.run(
      `UPDATE rate_limit_attempts SET first_at = NOW() - interval '2 days', last_at = NOW() - interval '2 days'
        WHERE key LIKE 'konto-sperren-benutzt|%'`,
    );
    await _req('src/account/credentials/loginLimiter.js').cleanUpLoginCounters();
    const again = await call(anonymous, 'POST', '/auth/lock-account', { token: link });
    assert.deepEqual([again.status, again.body.code], [409, 'cancel_link_invalid']);
  });

  await t.test('the mail after turning off the second factor carries the link', async () => {
    await db.run('UPDATE users SET must_change_password = false WHERE id = $1', [uid]);
    const secret = await zf.beginSetup(uid);
    const codes = await zf.confirmSetup(uid, zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now())));
    const r = await call(await signedIn(), 'POST', '/auth/second-factor/disable', { code: codes[0] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match((await mail('second_factor_disabled'))?.lockToken ?? '', /^\d+\.\d+\./);
  });
});
