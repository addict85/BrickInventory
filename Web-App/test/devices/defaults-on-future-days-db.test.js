/**
 * The configuration a new installation gets, on the day after every date the code or compat.json names: the
 * published app still signs in, binds its key and works, and the browser still signs in. A default that shuts
 * everybody out on a fixed day passes every test of today; this one meets that day first.
 *
 * Only the attestation root is the test's own: the real one signs no test device.
 *
 * Counter-checks (measured 27.12.2026, each on its own):
 *   A  in acceptedApp() (src/infra/configFields.ts) `builtIn` always [] → red: every day (the published
 *      app's key is refused, device_key_attestation)
 *   B  unboundAllowed() (src/devices/requestProof.ts) without its window, `return false` → red: every day (a fresh
 *      sign-in is refused before it can bind)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomBytes, sign } = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, testServices, environment } = require('../helpers/sources');
const attestation = require('../helpers/attestation');
environment({
  APP_BASE_URL: 'http://localhost',
  REQUEST_PROOF_REQUIRED_FROM: undefined,
  PASSKEY_ANDROID_CERTIFICATES: undefined,
  PASSKEY_ANDROID_PACKAGE: undefined,
  ATTESTATION_ROOTS: attestation.ENVIRONMENT.ATTESTATION_ROOTS,
});
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { loadConfig } = _req('src/infra/config.js');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

const DAY_MS = 86_400_000;
const LOCATIONS = '/api/v2/storage/locations';
/** What an installation without any setting of its own runs with. */
const DEFAULTS = loadConfig({ NODE_ENV: 'production' });
const REQUIRED_FROM = DEFAULTS.requestProofRequiredFrom.toISOString().slice(0, 10);

/** Every day named in compat.json, and the day signatures become due; each once, in order. */
const DATES = [
  ...new Set([
    REQUIRED_FROM,
    .../** @type {{ entries: { sunset: string, promisedUntil?: string }[] }} */ (
      require('../../compat.json')
    ).entries.flatMap(e => [e.sunset, ...(e.promisedUntil ? [e.promisedUntil] : [])]),
  ]),
].sort();

test('the default configuration on the day after every date the code names', {
  concurrency: 1,
  timeout: 60_000,
}, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  // NODE_ENV=test leaves request signing opt-in; an installation gets the default day.
  environment({ REQUEST_PROOF_REQUIRED_FROM: REQUIRED_FROM });
  const clock = testServices().account.clock;
  const NAME = `vorgabe_${process.pid}`;
  const PASS = 'Vorgabe-Passwort-9';
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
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
  // Two, because testServer has one session for all requests: the browser's sign-in would end the app's.
  const app = testServer(_req, { session: {}, t }).base;
  const browser = testServer(_req, { session: {}, t }).base;

  /** @param {string} target @param {{ base?: string, body?: unknown, token?: string, proof?: string }} [o] */
  const call = async (target, { base = app, body, token, proof } = {}) => {
    const r = await fetch(base + target, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(proof ? { 'x-request-proof': proof } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await r.json().catch(() => /** @type {null} */ (null));
    return { status: r.status, body: json };
  };
  /** The proof header of a bodyless request, as released apps send it.
   * @param {import('node:crypto').KeyObject} key @param {string} token @param {string} target */
  const proofFor = (key, token, target) => {
    const sha = (/** @type {string | Buffer} */ b) => createHash('sha256').update(b);
    const ts = Math.floor(clock.now() / 1000);
    const nonce = randomBytes(18).toString('base64url');
    const digest = sha('').digest('base64url');
    const message = ['BrickInventory-Request/1', 'GET', target, ts, nonce, digest, sha(token).digest('hex')].join('\n');
    const sig = sign('sha256', Buffer.from(message), { key, dsaEncoding: 'der' }).toString('base64');
    return `ts=${ts};nonce=${nonce};body=${digest};sig=${sig}`;
  };

  assert.ok(DATES.length >= 4, `compat.json names dates: ${DATES}`);
  for (const date of DATES)
    await t.test(`the day after ${date}`, async () => {
      clock.back();
      clock.ago(Math.max(0, Date.parse(date) + DAY_MS - Date.now()));
      await attestation.storeRevocationList(db, [], clock.date());

      const login = await call('/api/v2/auth/login', { body: { username: NAME, password: PASS, label: 'App' } });
      assert.equal(login.status, 200, `sign-in of the app: ${JSON.stringify(login.body)}`);
      const token = login.body.token;
      // The database keeps its own time: a sign-in of today would have missed its binding window long ago.
      await db.run('UPDATE api_tokens SET created_at = $2 WHERE user_id = $1 AND created_at <= NOW()', [
        uid,
        clock.date(),
      ]);
      const nonce = await call('/api/v2/device/key/nonce', { body: {}, token });
      assert.equal(nonce.status, 200, `nonce: ${JSON.stringify(nonce.body)}`);
      const k = attestation.chain({
        challenge: Buffer.from(nonce.body.nonce, 'base64url'),
        withoutLock: true,
        pkg: DEFAULTS.androidPackage,
        digest: Buffer.from(DEFAULTS.androidCertificates[0] ?? '00'.repeat(32), 'hex'),
      });
      const deposit = await call('/api/v2/device/key', { body: { chain: k.chain, purpose: 'request' }, token });
      assert.equal(deposit.status, 200, `the published app binds its key: ${JSON.stringify(deposit.body)}`);

      clock.ago(11 * 60_000);
      const list = await call(LOCATIONS, { token, proof: proofFor(k.privateKey, token, LOCATIONS) });
      assert.equal(list.status, 200, `a signed request after the binding window: ${JSON.stringify(list.body)}`);

      const web = await call('/api/v2/auth/login', {
        base: browser,
        body: { username: NAME, password: PASS, without_token: true },
      });
      assert.equal(web.status, 200, `sign-in of the browser: ${JSON.stringify(web.body)}`);
    });
});
