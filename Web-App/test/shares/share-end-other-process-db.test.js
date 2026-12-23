/**
 * A share that ends ends its guest sessions at once, also in another web process: the owner revokes,
 * rotates (“Erneut senden”) or lets it expire in this process, and the guest's very next request to a
 * separately started real server (dist/server.js) is refused. Nothing may hold the guest in a process cache.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  rotateToken() in src/shares/repository/shares.ts without the DELETE of share_sessions → red:
 *      “rotating the link ends the guest session in the other process” (200 instead of 401)
 * Counter-checks (planned, verify in test phase):
 *   B  guestSession() in src/shares/guest.ts without refuseIfEnded() → red: “expiry ends …” (the database's
 *      proof answers 401 instead of 410 share_expired)
 *   C  revoke() without the DELETE of share_sessions and refuseIfEnded() removed → red: “revoking ends …”
 *      (the session still reads)
 *   D  a cache of sessionByHash() per process (Map keyed by the hash) → red: all three cases
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, a built dist/.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer, portOf } = require('../helpers/server');
const { until } = require('../helpers/time');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { ownerHash, freshInviteLimit, OWNER_PASSWORD } = require('../helpers/share-owner');
const db = S.testData();

const ROOT = path.join(__dirname, '..', '..');
const P = process.pid;
const sent = mailFake();

/** @param {string} to */
const tokenFor = to => {
  const m = [...sent].reverse().find(x => x.to === to && /\/share#t=/.test(x.text));
  return m ? /\/share#t=([A-Za-z0-9_-]{43})/.exec(m.text)?.[1] : undefined;
};
/** @param {string} to */
const codeFor = to => {
  const m = [...sent].reverse().find(x => x.to === to && /\b\d{8}\b/.test(x.text) && !/\/share#t=/.test(x.text));
  return m ? /\b(\d{8})\b/.exec(m.text)?.[1] : undefined;
};

/** @returns {Promise<number>} */
const freePort = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, () => {
      const p = portOf(s);
      s.close(() => r(p));
    });
  });

test('an ended share ends the guest in another web process', { concurrency: 1, timeout: 180_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `sh_proc_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const owner = (
    await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id`, [name, await ownerHash()])
  ).id;
  await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10001-1')`, [owner]);
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = $1', [owner]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);

  const ownerSrv = testServer(_req, { session: { userId: owner }, t });
  const guestSrv = testServer(_req, { t });
  const port = await freePort();
  const other = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SESSION_SECRET: 'zweiter-prozess-geheimnis-lang-genug-1234', PORT: String(port) },
  });
  let log = '';
  other.stdout.on('data', d => {
    log += d;
  });
  other.stderr.on('data', d => {
    log += d;
  });
  t.after(() => {
    if (other.exitCode === null) other.kill('SIGKILL');
  });
  const live = async () =>
    (await fetch(`http://127.0.0.1:${port}/api/v2/health/live`).catch(() => /** @type {null} */ (null)))?.ok === true;
  assert.ok(await until(live, 60_000), log.slice(-1500));

  /** @param {string} base @param {string} method @param {string} url @param {unknown} [body] */
  const call = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  /** @param {string} method @param {string} url @param {Record<string, unknown>} [body] */
  const asOwner = async (method, url, body = {}) => {
    await freshInviteLimit(db);
    const proof = /^\/api\/v2\/shares$/.test(url) ? { password: OWNER_PASSWORD } : {};
    return call(ownerSrv.base, method, url, { ...proof, ...body });
  };
  /** A confirmed app guest of a new share; its header works on the other process.
   * @param {string} email */
  const confirmedGuest = async email => {
    const created = await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma', views: ['sets'] });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const token = tokenFor(email);
    assert.equal((await call(guestSrv.base, 'POST', '/api/v2/share/open', { token })).status, 200);
    const confirmed = await call(guestSrv.base, 'POST', '/api/v2/share/confirm', {
      token,
      code: codeFor(email),
      client: 'app',
    });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const auth = { authorization: `Share ${confirmed.body.guest_token}` };
    const before = await call(`http://127.0.0.1:${port}`, 'GET', '/api/v2/share/sets', undefined, auth);
    assert.equal(before.status, 200, `the other process reads the share: ${JSON.stringify(before.body)}`);
    return { id: created.body.share.id, token, auth };
  };
  /** @param {Record<string, string>} auth */
  const otherReads = auth => call(`http://127.0.0.1:${port}`, 'GET', '/api/v2/share/sets', undefined, auth);

  await t.test('revoking ends the guest session in the other process', async () => {
    const g = await confirmedGuest(`proc_rev_${P}@example.org`);
    assert.equal((await asOwner('POST', `/api/v2/shares/${g.id}/revoke`)).status, 200);
    const r = await otherReads(g.auth);
    assert.ok([401, 410].includes(r.status), `after revoking ${r.status} ${JSON.stringify(r.body)}`);
  });

  await t.test('expiry ends the guest session in the other process', async () => {
    const g = await confirmedGuest(`proc_exp_${P}@example.org`);
    await db.run(`UPDATE shares SET expires_at = now() - interval '1 second' WHERE id = $1`, [g.id]);
    const r = await otherReads(g.auth);
    assert.deepEqual([r.status, r.body?.code], [410, 'share_expired']);
  });

  await t.test('rotating the link ends the guest session in the other process', async () => {
    const email = `proc_rot_${P}@example.org`;
    const g = await confirmedGuest(email);
    const resent = await asOwner('POST', `/api/v2/shares/${g.id}/resend`);
    assert.equal(resent.status, 200, JSON.stringify(resent.body));
    const r = await otherReads(g.auth);
    assert.deepEqual([r.status, r.body?.code], [401, 'share_session_invalid']);
    assert.equal(
      (await db.get('SELECT count(*)::int AS n FROM share_sessions WHERE share_id = $1', [g.id])).n,
      0,
      'no session of the old link stays',
    );
    const fresh = tokenFor(email);
    assert.ok(fresh && fresh !== g.token, 'a new link was mailed');
    const old = await call(guestSrv.base, 'POST', '/api/v2/share/open', { token: g.token });
    assert.equal(sent.filter(m => m.to === email).length, 3, 'the old link sends no new code');
    assert.equal(old.status, 200, 'an unknown token gets the same answer as a real one');
  });
});
