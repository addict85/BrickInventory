/**
 * The guest page hands a share to the app without the token in the app link (src/shares/handoff.ts), and the
 * share belongs to the first app device that confirms its code (migration 0193, shares.bound_request_key).
 *
 * Counter-checks (18.12.2026, not yet run; each alone, then reverted):
 *   A  redeemHandoff() without the `used.count > 1` check → red: “a handoff opens once …” (second redeem 200)
 *   B  redeemHandoff() without the `exp` comparison → red: the same test (200 after three minutes)
 *   C  confirmShare() without claimShare() → red: “the first app device owns the share …” (second device 200)
 *   D  claimShare() binding a web confirmation too (key '' for web) → red: the same test (the browser's own
 *      first confirmation is 403 instead of the app's)
 *   E  setToken() without `bound_request_key = NULL` → red: “a new link from the owner …” (still 403)
 *   F  (19.12.2026, run) redeemHandoff() without the canonical-spelling check → red: “a handoff opens once …”
 *      (the handle with a trailing `x` decodes to the same bytes and redeems again: 200)
 *   G  (20.12.2026, not yet run) refuseIfEnded() not called in openShare() → red: “a revoked share: the handoff …”
 *      (the redeemed token opens: 200 instead of 410)
 *   H  (20.12.2026, not yet run) revoke() (src/shares/repository) without deleting the guest sessions → red: “… and the guest's open
 *      session ends with it” (the session still reads: 200)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
S.environment({ APP_BASE_URL: 'http://localhost', REQUEST_PROOF_REQUIRED_FROM: undefined });
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { OWNER_PASSWORD, ownerHash, freshInviteLimit } = require('../helpers/share-owner');
const db = S.testData();

const sent = mailFake();
const P = process.pid;

const tokenFor = (/** @type {string} */ to) => {
  const m = [...sent].reverse().find(x => x.to === to && /\/share#t=/.test(x.text));
  return m ? (/\/share#t=([A-Za-z0-9_-]{43})/.exec(m.text)?.[1] ?? null) : null;
};
const codeFor = (/** @type {string} */ to) => {
  const m = [...sent].reverse().find(x => x.to === to && /\b\d{8}\b/.test(x.text) && !/\/share#t=/.test(x.text));
  return m ? (/\b(\d{8})\b/.exec(m.text)?.[1] ?? null) : null;
};
const deviceKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .publicKey.export({ type: 'spki', format: 'der' })
    .toString('base64');

test('share handoff and device binding', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const clock = S.testServices().account.clock;
  const NAME = `sho_owner_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const ownerId = (
    await db.get('INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id', [NAME, await ownerHash()])
  ).id;
  await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10001-1')`, [ownerId]);
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);

  const ownerSrv = testServer(_req, { session: { userId: ownerId }, t });
  const guestSrv = testServer(_req, { t });
  /** @param {string} base @param {string} method @param {string} url @param {object} [body] */
  const call = async (base, method, url, body) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await r.text();
    const json = text ? JSON.parse(text) : null;
    return { status: r.status, code: json?.code, body: json };
  };
  /** @param {string} method @param {string} url @param {object} [body] */
  const asGuest = (method, url, body) => call(guestSrv.base, method, url, body);

  /** @param {string} email */
  const invite = async email => {
    await freshInviteLimit(db);
    const created = await call(ownerSrv.base, 'POST', '/api/v2/shares', {
      email,
      invitee_name: 'Oma',
      views: ['sets'],
      password: OWNER_PASSWORD,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const token = tokenFor(email);
    assert.ok(token, 'the invitation carries a token');
    return { id: created.body.share.id, token };
  };
  /** @param {string} email @param {string} token @param {'web' | 'app'} client @param {string} [key] */
  const confirm = async (email, token, client, key) => {
    assert.equal((await asGuest('POST', '/api/v2/share/open', { token, client })).status, 200);
    return asGuest('POST', '/api/v2/share/confirm', {
      token,
      code: codeFor(email),
      client,
      ...(key ? { request_key: key } : {}),
    });
  };

  await t.test('a handoff opens once, within two minutes, and carries no token in plain sight', async () => {
    const { token } = await invite(`handoff_${P}@example.org`);
    const made = await asGuest('POST', '/api/v2/share/handoff', { token });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.ok(!made.body.handoff.includes(token), 'the token is sealed, not copied');
    assert.equal(made.body.expires_in, 120);
    const first = await asGuest('POST', '/api/v2/share/handoff/redeem', { handoff: made.body.handoff });
    assert.deepEqual([first.status, first.body.token], [200, token]);
    const again = await asGuest('POST', '/api/v2/share/handoff/redeem', { handoff: made.body.handoff });
    assert.deepEqual([again.status, again.code], [400, 'share_handoff_invalid'], 'a catching app leaves nothing');

    const late = await asGuest('POST', '/api/v2/share/handoff', { token });
    clock.ago(3 * 60_000);
    const expired = await asGuest('POST', '/api/v2/share/handoff/redeem', { handoff: late.body.handoff });
    clock.back();
    assert.deepEqual([expired.status, expired.code], [400, 'share_handoff_invalid']);
    const forged = await asGuest('POST', '/api/v2/share/handoff/redeem', { handoff: `${late.body.handoff}x` });
    assert.equal(forged.status, 400);
  });

  await t.test('the first app device owns the share; another device and the browser need a new link', async () => {
    const email = `bind_${P}@example.org`;
    const { token } = await invite(email);
    const web = await confirm(email, token, 'web');
    assert.equal(web.status, 200, 'unbound, the browser opens it as before');
    const first = deviceKey();
    const own = await confirm(email, token, 'app', first);
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const again = await confirm(email, token, 'app', first);
    assert.equal(again.status, 200, 'the same device confirms again');
    const other = await confirm(email, token, 'app', deviceKey());
    assert.deepEqual([other.status, other.code], [403, 'share_bound_elsewhere']);
    const browser = await confirm(email, token, 'web');
    assert.deepEqual([browser.status, browser.code], [403, 'share_bound_elsewhere']);
  });

  await t.test('a revoked share: the handoff still redeems its sealed token, but nothing opens with it', async () => {
    const { id, token } = await invite(`revoked_${P}@example.org`);
    const made = await asGuest('POST', '/api/v2/share/handoff', { token });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const revoked = await call(ownerSrv.base, 'POST', `/api/v2/shares/${id}/revoke`);
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    const redeemed = await asGuest('POST', '/api/v2/share/handoff/redeem', { handoff: made.body.handoff });
    assert.equal(redeemed.status, 200, 'the handle itself is stateless');
    const opened = await asGuest('POST', '/api/v2/share/open', { token: redeemed.body.token, client: 'app' });
    assert.deepEqual([opened.status, opened.code], [410, 'share_revoked']);
  });

  await t.test("… and the guest's open session ends with it", async () => {
    const email = `ended_${P}@example.org`;
    const { id, token } = await invite(email);
    const confirmed = await confirm(email, token, 'app', deviceKey());
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const secret = confirmed.body.guest_token;
    assert.ok(secret, 'the app receives the guest credential');
    const read = () =>
      fetch(`${guestSrv.base}/api/v2/share/info`, { headers: { authorization: `Share ${secret}` } }).then(
        r => r.status,
      );
    const before = await read();
    assert.equal((await call(ownerSrv.base, 'POST', `/api/v2/shares/${id}/revoke`)).status, 200);
    assert.notEqual(await read(), 200, `the session read ${before} before and must not read after the revoke`);
    assert.equal((await db.get('SELECT count(*)::int AS n FROM share_sessions WHERE share_id = $1', [id])).n, 0);
  });

  await t.test('a new link from the owner (resend) clears the binding', async () => {
    const email = `rebind_${P}@example.org`;
    const { id, token } = await invite(email);
    assert.equal((await confirm(email, token, 'app', deviceKey())).status, 200);
    const resent = await call(ownerSrv.base, 'POST', `/api/v2/shares/${id}/resend`);
    assert.equal(resent.status, 200, JSON.stringify(resent.body));
    const fresh = tokenFor(email);
    assert.ok(fresh && fresh !== token, 'a new token');
    const next = await confirm(email, fresh, 'app', deviceKey());
    assert.equal(next.status, 200, JSON.stringify(next.body));
  });
});
