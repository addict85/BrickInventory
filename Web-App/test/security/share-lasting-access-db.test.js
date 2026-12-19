/**
 * A share is lasting access: whoever holds its link and code reads the collection until it ends, past
 * a captured session. So creating and extending one need the step-up proof (session and app token
 * alike), the owner gets a notice with "lock the account", and every way of ending the accesses (the
 * lock link, a password change, a reset by mail) revokes the shares too. A deactivated owner's guest
 * is told the share ended (410) instead of reading empty lists.
 *
 * Counter-checks (measured 15.12.2026, each alone, then reverted):
 *   A  requireStepUp() removed from POST /api/v2/shares (routes/api/shares.ts) → red: every test (500
 *      step-up undecided, also where a share is created with the proof)
 *   B  the same in POST /api/v2/shares/:id/extend → red: “creating and extending a share need the proof …”
 *   C  the share_created notice left out of POST /api/v2/shares → red: “the owner learns of a new share …”
 *      and “the lock link revokes …” (no mail carries the link)
 *   D  'share_created' taken out of LOCK_LINK (src/account/accountNotice.ts) → red: the same two tests
 *   E  endAccesses() (src/account/accounts/accounts.ts) without endShares() → red: “the lock link revokes …”,
 *      “a password change revokes …”, “a reset by mail revokes …” (200 instead of 410) and the last test
 *   F  guestSession() (src/shares/guest.ts) without the owner_active check → red: “a deactivated
 *      owner's guest …” (200 instead of 410)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';
process.env.APP_BASE_URL = 'http://localhost';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { until } = require('../helpers/time');
const { OWNER_PASSWORD, ownerHash, freshInviteLimit } = require('../helpers/share-owner');
const db = S.testData();

const sent = mailFake();
const P = process.pid;
const NEW_PASSWORD = 'Freigabe-Passwort-2';

/** The newest mail to `to` whose text matches `pattern`, waited for: notices go out in the background.
 * @param {string} to
 * @param {RegExp} pattern
 */
async function mailTo(to, pattern) {
  const find = () => [...sent].reverse().find(m => m.to === to && pattern.test(m.text));
  await until(find, 3000);
  return find();
}

test('a share is lasting access', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `sla_${P}`;
  const OWNER_MAIL = `${NAME}@example.org`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
       VALUES ($1, $2, $3, true, true) RETURNING id`,
      [NAME, OWNER_MAIL, await ownerHash()],
    )
  ).id;
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const anonymous = testServer(_req, { t }).base;
  /** A session as after a fresh sign-in: ending the accesses raises the session version. */
  const signedIn = async () => {
    const v = (await db.get('SELECT session_version FROM users WHERE id = $1', [uid])).session_version;
    return testServer(_req, { session: { userId: uid, username: NAME, sessionVersion: v }, t }).base;
  };
  /** @param {string} base @param {string} method @param {string} url @param {unknown} [body] */
  const call = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  /** @param {{ status: number; body: any; }} r @param {string} code */
  const refused = (r, code) => {
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.code, code, JSON.stringify(r.body));
    assert.equal(r.body.step_up, 'password', JSON.stringify(r.body));
  };
  /** Back in for the next step, as "forgot password" would do. */
  const backIn = async () =>
    db.run('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1', [uid, await ownerHash()]);
  let n = 0;
  /**
   * @param {string} base
   * @param {{ password?: string }} proof
   * @param {{ authorization: string; }} [headers]
   */
  const invite = async (base, proof, headers) => {
    await freshInviteLimit(db);
    return call(
      base,
      'POST',
      '/api/v2/shares',
      { email: `sla${++n}_${P}@example.org`, invitee_name: 'Oma', views: ['sets'], ...proof },
      headers,
    );
  };
  /** A share opened and confirmed by its guest as the app does; returns the guest's header. */
  const confirmedGuest = async () => {
    const created = await invite(await signedIn(), { password: OWNER_PASSWORD });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const email = created.body.share.email;
    const token = /\/share#t=([A-Za-z0-9_-]{43})/.exec((await mailTo(email, /\/share#t=/)).text)[1];
    assert.equal((await call(anonymous, 'POST', '/api/v2/share/open', { token })).status, 200);
    const code = /\b(\d{8})\b/.exec((await mailTo(email, /\b\d{8}\b/)).text)[1];
    const confirmed = await call(anonymous, 'POST', '/api/v2/share/confirm', { token, code, client: 'app' });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const auth = { authorization: `Share ${confirmed.body.guest_token}` };
    assert.equal((await call(anonymous, 'GET', '/api/v2/share/info', undefined, auth)).status, 200);
    return { id: created.body.share.id, email, auth };
  };
  /** @param {{ id: any; email: any; auth: { authorization: string; }; }} g */
  const ended = async g => {
    const r = await call(anonymous, 'GET', '/api/v2/share/info', undefined, g.auth);
    assert.ok([401, 410].includes(r.status), `the guest still reads: ${r.status} ${JSON.stringify(r.body)}`);
    const row = await db.get('SELECT revoked_at FROM shares WHERE id = $1', [g.id]);
    assert.ok(row.revoked_at, 'the share is not revoked');
  };

  await t.test('creating and extending a share need the proof, for a session and an app token alike', async () => {
    const session = await signedIn();
    refused(await invite(session, {}), 'current_password_required');
    refused(await invite(session, { password: 'falsch' }), 'current_password_wrong');
    const created = await invite(session, { password: OWNER_PASSWORD });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const extend = `/api/v2/shares/${created.body.share.id}/extend`;
    refused(await call(session, 'POST', extend, { valid_days: 30 }), 'current_password_required');
    const extended = await call(session, 'POST', extend, { valid_days: 30, password: OWNER_PASSWORD });
    assert.equal(extended.status, 200, JSON.stringify(extended.body));

    const login = await call(anonymous, 'POST', '/api/v2/auth/login', {
      username: NAME,
      password: OWNER_PASSWORD,
      label: 'Probe',
    });
    const bearer = { authorization: `Bearer ${login.body.token}` };
    assert.ok(login.body.token, JSON.stringify(login.body));
    refused(await invite(anonymous, {}, bearer), 'current_password_required');
    assert.equal((await invite(anonymous, { password: OWNER_PASSWORD }, bearer)).status, 200);
  });

  await t.test('the owner learns of a new share by mail, with the link to lock the account', async () => {
    const created = await invite(await signedIn(), { password: OWNER_PASSWORD });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const notice = await mailTo(OWNER_MAIL, new RegExp(created.body.share.email.replace(/\./g, '\\.')));
    assert.ok(notice, 'no notice to the owner');
    assert.match(notice.text, /\/konto-sperren#token=\d+\.\d+\.[0-9a-f]+/);
  });

  await t.test('the lock link revokes every share and says so', async () => {
    const g = await confirmedGuest();
    const notice = await mailTo(OWNER_MAIL, new RegExp(g.email.replace(/\./g, '\\.')));
    const link = /\/konto-sperren#token=(\S+)/.exec(notice.text)[1];
    const r = await call(anonymous, 'POST', '/api/v2/auth/lock-account', { token: link });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await ended(g);
    const active = await db.get(
      'SELECT count(*)::int AS n FROM shares WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()',
      [uid],
    );
    assert.equal(active.n, 0, 'a share outlived the lock');
    assert.ok(await mailTo(OWNER_MAIL, /aktive Freigabe/), 'the lock mail does not name the shares');
    await backIn();
  });

  await t.test('a password change revokes every share', async () => {
    const g = await confirmedGuest();
    const r = await call(await signedIn(), 'POST', '/api/v2/auth/change-password', {
      current: OWNER_PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await ended(g);
    await backIn();
  });

  await t.test('a reset by mail revokes every share', async () => {
    const g = await confirmedGuest();
    assert.equal((await call(anonymous, 'POST', '/api/v2/auth/forgot-password', { email: OWNER_MAIL })).status, 200);
    const token = /\/reset-password#token=([^\s"<]+)/.exec(
      (await mailTo(OWNER_MAIL, /\/reset-password#token=/)).text,
    )[1];
    const r = await call(anonymous, 'POST', '/api/v2/auth/reset-password', { token, password: NEW_PASSWORD });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await ended(g);
    await backIn();
  });

  await t.test("a deactivated owner's guest is told the share ended", async () => {
    const g = await confirmedGuest();
    await db.run('UPDATE users SET is_active = false WHERE id = $1', [uid]);
    try {
      const r = await call(anonymous, 'GET', '/api/v2/share/info', undefined, g.auth);
      assert.deepEqual([r.status, r.body.code], [410, 'share_revoked'], JSON.stringify(r.body));
    } finally {
      await db.run('UPDATE users SET is_active = true WHERE id = $1', [uid]);
    }
  });
});
