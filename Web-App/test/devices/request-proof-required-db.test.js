/**
 * REQUEST_PROOF_REQUIRED_FROM on the real middleware chain (testServer): from that day an app token family without
 * a request key is refused once its deposit window (KEY_DEADLINE_S, ten minutes) has passed, on every bearer
 * request and at rotation, so the app has to sign in again and bind. Inside the window the family still goes
 * unsigned, because the app needs its token to deposit the key. Unset or in the future, unbound families keep
 * working. The device list says which access is bound. The test clock jumps over the window instead of waiting.
 *
 * Counter-checks (measured 12.12.2026, each on its own):
 *   A  unboundAllowed() always true → red: "from the day on, an unbound family past its window is refused"
 *      (200 instead of 401) and "a family created after the day that missed its deposit is refused"
 *   B  in unboundAllowed() the window check dropped (refused as soon as the day applies) → red: "inside its
 *      window a new family still goes unsigned and can bind" (the fresh sign-in 401)
 *   C  in unboundAllowed() the comparison with the day dropped (refused whenever set) → red: "a day in the future
 *      changes nothing yet" (401 instead of 200)
 *   D  in proofRefusal() `key_missing` passed as null → red: "from the day on …" and "a family created after the
 *      day …" (200 instead of 401)
 *   E  request_bound always false in accessesList() → red: "the device list says which access is bound"
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomBytes, sign } = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, testServices, environment } = require('../helpers/sources');
const attestation = require('../helpers/attestation');
environment({ APP_BASE_URL: 'http://localhost', REQUEST_PROOF_REQUIRED_FROM: undefined, ...attestation.ENVIRONMENT });
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

/** @param {Buffer | string} b */
const sha256 = b => createHash('sha256').update(b);
const WINDOW_PASSED_MS = 11 * 60_000;
const DAY_MS = 86_400_000;

test('request proof required from a day on', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const clock = testServices().account.clock;
  const NAME = `pflicht_${process.pid}`;
  const PASS = 'Anfrage-Pflicht-9';
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  await attestation.storeRevocationList(db);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, $2, true, true) RETURNING id`,
      [NAME, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    clock.back();
    environment({ REQUEST_PROOF_REQUIRED_FROM: undefined });
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: {}, t });
  /** The day as the setting takes it, counted from the test clock. @param {number} offsetMs */
  const day = offsetMs => new Date(clock.now() + offsetMs).toISOString().slice(0, 10);
  const requiredFrom = (/** @type {string | undefined} */ value) => environment({ REQUEST_PROOF_REQUIRED_FROM: value });

  /**
   * @param {string} target
   * @param {{ method?: string, token?: string, body?: string, proofHeader?: string }} [o]
   */
  const call = async (target, { method = 'GET', token, body, proofHeader } = {}) => {
    const r = await fetch(base + target, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(proofHeader ? { 'x-request-proof': proofHeader } : {}),
      },
      ...(body !== undefined ? { body } : {}),
    });
    const json = await r.json().catch(() => /** @type {null} */ (null));
    return { status: r.status, code: json?.code, body: json };
  };
  /** Version 1 as released apps sign it, with the time of the test clock. */
  /**
   * @param {import('node:crypto').KeyObject} key @param {string} token @param {string} target
   * @param {string} [method] @param {string} [body]
   */
  const signed = (key, token, target, method = 'GET', body = undefined) => {
    const ts = Math.floor(clock.now() / 1000);
    const nonce = randomBytes(18).toString('base64url');
    const digest = sha256(Buffer.from(body ?? '')).digest('base64url');
    const message = ['BrickInventory-Request/1', method, target, ts, nonce, digest, sha256(token).digest('hex')];
    const sig = sign('sha256', Buffer.from(message.join('\n'), 'utf8'), { key, dsaEncoding: 'der' });
    return call(target, {
      method,
      token,
      body,
      proofHeader: `ts=${ts};nonce=${nonce};body=${digest};sig=${sig.toString('base64')}`,
    });
  };
  const signIn = async () => {
    const r = await call('/api/v2/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: NAME, password: PASS, label: 'Probe' }),
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.token;
  };
  /** Nonce and deposit, unsigned: the family is still inside its window.
   * @param {string} token
   */
  const bind = async token => {
    const n = await call('/api/v2/device/key/nonce', { method: 'POST', token });
    assert.equal(n.status, 200, JSON.stringify(n.body));
    const k = attestation.chain({ challenge: Buffer.from(n.body.nonce, 'base64url'), withoutLock: true });
    const r = await call('/api/v2/device/key', {
      method: 'POST',
      token,
      body: JSON.stringify({ chain: k.chain, purpose: 'request' }),
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return k.privateKey;
  };
  const LOCATIONS = '/api/v2/storage/locations';

  const old = await signIn();
  const bound = await signIn();
  const key = await bind(bound);

  await t.test('the device list says which access is bound', async () => {
    const r = await signed(key, bound, '/api/v2/settings/tokens');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const own = r.body.tokens.find((/** @type {{ current: unknown }} */ x) => x.current);
    const others = r.body.tokens.filter((/** @type {{ current: unknown }} */ x) => !x.current);
    assert.equal(own?.request_bound, true, JSON.stringify(r.body.tokens));
    assert.ok(others.length >= 1, JSON.stringify(r.body.tokens));
    for (const x of others) assert.equal(x.request_bound, false, JSON.stringify(x));
  });

  clock.ago(WINDOW_PASSED_MS);

  await t.test('without the setting an unbound family keeps working past its window', async () => {
    assert.equal((await call(LOCATIONS, { token: old })).status, 200);
  });

  await t.test('a day in the future changes nothing yet', async () => {
    requiredFrom(day(2 * DAY_MS));
    assert.equal((await call(LOCATIONS, { token: old })).status, 200);
  });

  await t.test('from the day on, an unbound family past its window is refused, rotation included', async () => {
    requiredFrom(day(-DAY_MS));
    const r = await call(LOCATIONS, { token: old });
    assert.deepEqual([r.status, r.code], [401, 'request_proof_required']);
    const me = await call('/api/v2/auth/me', { token: old });
    assert.deepEqual([me.status, me.code], [401, 'request_proof_required']);
    const swap = await call('/api/v2/auth/rotate-token', { method: 'POST', token: old });
    assert.deepEqual([swap.status, swap.code], [401, 'request_proof_required']);
    // A bound family is not touched by the day.
    assert.equal((await signed(key, bound, LOCATIONS)).status, 200);
  });

  clock.back();
  const fresh = await signIn();
  const binding = await signIn();

  await t.test('inside its window a new family still goes unsigned and can bind', async () => {
    assert.equal((await call(LOCATIONS, { token: fresh })).status, 200);
    const k = await bind(binding);
    clock.ago(WINDOW_PASSED_MS);
    assert.equal((await signed(k, binding, LOCATIONS)).status, 200);
  });

  await t.test('a family created after the day that missed its deposit is refused', async () => {
    const r = await call(LOCATIONS, { token: fresh });
    assert.deepEqual([r.status, r.code], [401, 'request_proof_required']);
    const n = await call('/api/v2/device/key/nonce', { method: 'POST', token: fresh });
    assert.deepEqual([n.status, n.code], [401, 'request_proof_required'], 'no late binding either');
  });
});
