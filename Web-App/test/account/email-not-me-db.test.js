/**
 * „Das war ich nicht“: the mail to the old address carries a one-time link that discards
 * the pending new address — or restores the old one if the new one was already confirmed —
 * and ends every session and token of the account (src/account/accounts/changeProfile.ts).
 *
 * Counter-checks (measured 29.11.2026, each alone):
 *   A  in revertEmailChange() endAccesses() left out → red: “the link discards the pending
 *      address and ends every access” (the token still applies)
 *   B  in the repository the CASE always keeps `u.email` → red: “… restores the old address”
 *   C  the link not consumed (email_revert_token stays) → red: “… applies once”
 *   D  addressMails() passes no link → red: “the mail to the old address carries the link”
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
/** @type {{ to: string, fresh: string, notMeUrl: string }[]} */
const changed = [];
/** @type {{ to: string, token: string }[]} */
const verifications = [];
replaceServices('mail', {
  mailEmailChanged: async (
    /** @type {string} */ to,
    /** @type {string} */ _name,
    /** @type {string} */ fresh,
    /** @type {string} */ _lang,
    /** @type {string} */ notMeUrl,
  ) => {
    changed.push({ to, fresh, notMeUrl });
    return { success: true };
  },
  mailVerification: async (/** @type {string} */ to, /** @type {string} */ token) => {
    verifications.push({ to, token });
    return { success: true };
  },
  mailAccountNotice: async () => ({ success: true }),
});

const _req = buildAndRequire();
const { openedUser } = require('../helpers/personal');
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const auth = _req('src/account/deviceAuth/deviceToken.js');
const tokenCache = _req('src/account/deviceAuth/tokenCache.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Das-war-ich-nicht-1';

test('„Das war ich nicht“ takes an address change back', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `nichtich_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
     VALUES ($1, $2, $3, true, true) RETURNING id`,
      [NAME, `${NAME}@alt.example`, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const anonymous = testServer(_req, { t }).base;
  /** @param {string} b @param {string} route @param {unknown} body */
  const post = async (b, route, body, method = 'POST') => {
    const r = await fetch(`${b}/api/v2${route}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  // Every redeemed link ends the sessions: each change comes from a fresh one.
  const signedIn = async () => {
    const v = (await db.get('SELECT session_version FROM users WHERE id = $1', [uid])).session_version;
    return testServer(_req, { session: { userId: uid, username: NAME, sessionVersion: v }, t }).base;
  };
  /** @param {string} email */
  const requestChange = async email => {
    const r = await post(await signedIn(), '/auth/profile', { username: NAME, email, password_current: PASS }, 'PUT');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const m = changed.at(-1);
    assert.ok(m, 'a change mail went out');
    return new URL(m.notMeUrl).hash.replace('#token=', '');
  };
  /** @param {string} token */
  const applies = async token => {
    tokenCache.emptyTokenCache();
    return (await auth.checkToken(token, {})).user !== null;
  };
  const row = async () => {
    const u = await openedUser(_req, db, uid);
    return { email: u?.email, new_email: u?.new_email };
  };

  await t.test('the mail to the old address carries the link', async () => {
    await requestChange(`${NAME}@eins.example`);
    const m = changed.at(-1);
    assert.ok(m, 'a change mail went out');
    assert.equal(m.to, `${NAME}@alt.example`);
    assert.match(String(m.notMeUrl), /^https:\/\/inventar\.example\.org\/email-nicht-ich#token=[0-9a-f]{64}$/);
  });

  await t.test('the link discards the pending address and ends every access', async () => {
    const token = await requestChange(`${NAME}@zwei.example`);
    const device = await auth.createToken(uid, 'Telefon', true);
    assert.equal(await applies(device), true, 'precondition: the token applies');
    const r = await post(anonymous, '/auth/email-not-me', { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await row(), { email: `${NAME}@alt.example`, new_email: null });
    assert.equal(await applies(device), false, 'the token still applies');
  });

  await t.test('the link applies once', async () => {
    const token = await requestChange(`${NAME}@drei.example`);
    assert.equal((await post(anonymous, '/auth/email-not-me', { token })).status, 200);
    const again = await post(anonymous, '/auth/email-not-me', { token });
    assert.deepEqual([again.status, again.body.code], [409, 'cancel_link_invalid']);
    const wrong = await post(anonymous, '/auth/email-not-me', { token: 'f'.repeat(64) });
    assert.equal(wrong.status, 409);
  });

  await t.test('after the new address was confirmed the link restores the old address', async () => {
    verifications.length = 0;
    const token = await requestChange(`${NAME}@vier.example`);
    const link = verifications.at(-1);
    assert.ok(link, 'a confirmation mail went out');
    assert.equal((await post(anonymous, '/auth/confirm-email', { token: link.token })).status, 200);
    assert.equal((await row()).email, `${NAME}@vier.example`, 'precondition: the new address applies');
    assert.equal((await post(anonymous, '/auth/email-not-me', { token })).status, 200);
    assert.deepEqual(await row(), { email: `${NAME}@alt.example`, new_email: null });
  });
});
