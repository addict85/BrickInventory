/**
 * Devices whose key Android does not vouch for (unlocked bootloader, foreign system, no attestation): the refusal says
 * in `attestation` whether trying again can help, and REQUEST_KEY_WITHOUT_ATTESTATION binds them to a key all the same,
 * marked as not attested and never usable for the step-up. Over the real middleware chain (testServer).
 *
 * Counter-checks (each on its own, then reverted):
 *   A  TEMPORARY in src/devices/attestation/refusal.ts empty → red: “the refusal says whether trying again can help”
 *   B  the one-certificate case in checkChain() deleted → red: the same test (unknown_root instead of no_attestation)
 *   C  requestKeyOf() without the look at the setting → red: “without the setting nothing is bound”
 *   D  requestKeyOf() without `permanent` → red: “a temporary refusal binds nothing, even with the setting”
 *   E  createRequestKey() writing attested = true always → red: “with the setting the access is bound and marked”
 *   F  depositKey() taking unattestedKey() like the request key → red: “an unattested key never opens the step-up”
 *   G  the entry in switchedOff() (src/infra/configChecks.ts) deleted → red: “operation starts with it only when confirmed”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, generateKeyPairSync, randomBytes, sign } = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, testServices, environment } = require('../helpers/sources');
const attestation = require('../helpers/attestation');
environment({ APP_BASE_URL: 'http://localhost', ...attestation.ENVIRONMENT });
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

/** What the keystore gives when it cannot attest: the key's own certificate, signed by itself. */
function selfSigned() {
  const k = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const names = { subject: 'Android Keystore Key', issuer: 'Android Keystore Key' };
  const certBytes = attestation.certificate({ ...names, public_key: k.publicKey, signer: k.privateKey });
  return { chain: [certBytes.toString('base64')], privateKey: k.privateKey };
}

test('operation starts with it only when confirmed', () => {
  const { startBans } = _req('src/infra/config.js');
  const env = { NODE_ENV: 'production', REQUEST_KEY_WITHOUT_ATTESTATION: '1' };
  /** @param {Record<string, string>} e */
  const named = e => startBans(e).some((/** @type {string} */ b) => b.includes('REQUEST_KEY_WITHOUT_ATTESTATION'));
  assert.equal(named(env), true);
  assert.equal(named({ ...env, PROTECTION_OFF_CONFIRMED: 'REQUEST_KEY_WITHOUT_ATTESTATION' }), false);
});

test('request keys without attestation', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `unattested_${process.pid}`;
  const PASS = 'Anfrage-Signatur-9';
  await attestation.storeRevocationList(db);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, $2, true, true) RETURNING id`,
      [NAME, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    environment({ REQUEST_KEY_WITHOUT_ATTESTATION: undefined });
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: {}, t });

  /**
   * @param {string} target
   * @param {{ token?: string, body?: unknown, key?: import('node:crypto').KeyObject }} [o] `key` signs the request
   */
  const call = async (target, { token, body, key } = {}) => {
    const method = target.startsWith('/api/v2/settings') ? 'GET' : 'POST';
    const text = body === undefined ? '' : JSON.stringify(body);
    const digest = createHash('sha256').update(text).digest('base64url');
    const [ts, nonce] = [Math.floor(Date.now() / 1000), randomBytes(18).toString('base64url')];
    const tokenDigest = createHash('sha256')
      .update(token ?? '')
      .digest('hex');
    const lines = ['BrickInventory-Request/1', method, target, ts, nonce, digest, tokenDigest];
    const sig = key && sign('sha256', Buffer.from(lines.join('\n')), { key, dsaEncoding: 'der' }).toString('base64');
    const r = await fetch(base + target, {
      method,
      headers: {
        ...(text ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(sig ? { 'x-request-proof': `ts=${ts};nonce=${nonce};body=${digest};sig=${sig}` } : {}),
      },
      ...(text ? { body: text } : {}),
    });
    /** @type {any} */
    const json = await r.json();
    return { status: r.status, body: json };
  };
  /** @param {string[]} [chain] */
  const signIn = async chain => {
    const body = { username: NAME, password: PASS, label: 'Probe', ...(chain ? { request_key: { chain } } : {}) };
    const r = await call('/api/v2/auth/login', { body });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  /** @param {string} token @param {(challenge: Buffer) => { chain: string[] }} make @param {string} [purpose] */
  const deposit = async (token, make, purpose = 'request') => {
    const n = await call('/api/v2/device/key/nonce', { token });
    const { chain } = make(Buffer.from(n.body.nonce ?? '', 'base64url'));
    return call('/api/v2/device/key', { token, body: { chain, purpose } });
  };
  /** @param {Partial<Parameters<typeof attestation.chain>[0]>} o */
  const device = o => (/** @type {Buffer} */ challenge) => attestation.chain({ challenge, withoutLock: true, ...o });

  await t.test('the refusal says whether trying again can help', async () => {
    const token = (await signIn()).token;
    /** @type {[string, boolean, (c: Buffer) => { chain: string[] }][]} */
    const cases = [
      ['bootloader_unlocked', true, device({ openBootloader: true })],
      ['boot_unverified', true, device({ bootState: 1 })],
      ['software_key', true, device({ confidence: 0 })],
      ['foreign_app', true, device({ digest: Buffer.alloc(32, 7) })],
      ['no_attestation', true, selfSigned],
      ['unknown_root', true, device({ root: attestation.newRoot('Foreign root') })],
      ['challenge', false, () => device({})(randomBytes(32))],
    ];
    for (const [reason, permanent, make] of cases) {
      const r = await deposit(token, make);
      assert.deepEqual([r.status, r.body.code], [400, 'device_key_attestation'], reason);
      assert.deepEqual(r.body.attestation, { reason, permanent });
    }
  });

  await t.test('without the setting nothing is bound, and the sign-in says why', async () => {
    const plain = await signIn(selfSigned().chain);
    assert.equal(plain.request_key_bound, false);
    assert.deepEqual(plain.request_key_refusal, { reason: 'no_attestation', permanent: true });
    const list = await call('/api/v2/settings/tokens', { token: plain.token });
    assert.deepEqual(
      list.body.tokens.map((/** @type {any} */ x) => [x.request_bound, x.request_attested]),
      list.body.tokens.map(() => [false, null]),
    );
  });

  await t.test('with the setting the access is bound and marked', async () => {
    environment({ REQUEST_KEY_WITHOUT_ATTESTATION: '1' });
    const overview = () =>
      _req('src/infra/accountContext.js').inSystemContext('Test', () => testServices().devices.bindingOverview());
    const before = (await overview()).unattested_families;

    const own = selfSigned();
    const inline = await signIn(own.chain);
    assert.deepEqual([inline.request_key_bound, inline.request_key_attested], [true, false]);
    const { token } = inline;
    assert.equal((await call('/api/v2/settings/tokens', { token })).status, 401, 'the token alone still opens it');
    const list = await call('/api/v2/settings/tokens', { token, key: own.privateKey });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const me = list.body.tokens.find((/** @type {any} */ x) => x.current);
    assert.deepEqual([me.request_bound, me.request_attested], [true, false]);

    const later = await deposit((await signIn()).token, device({ openBootloader: true }));
    assert.deepEqual([later.status, later.body.attested], [200, false], JSON.stringify(later.body));
    const sound = await deposit((await signIn()).token, device({}));
    assert.deepEqual([sound.status, sound.body.attested], [200, true], 'a device that can attest stays attested');
    assert.equal((await overview()).unattested_families, before + 2);
  });

  await t.test('a temporary refusal binds nothing, even with the setting', async () => {
    const token = (await signIn()).token;
    await db.run("DELETE FROM run_state WHERE key = 'attestation_widerruf'");
    const waiting = await deposit(token, device({}));
    await attestation.storeRevocationList(db);
    assert.deepEqual(waiting.body.attestation, { reason: 'server_not_ready', permanent: false });
    const stale = await deposit(token, () => device({})(randomBytes(32)));
    assert.deepEqual(stale.body.attestation, { reason: 'challenge', permanent: false });
    assert.equal((await call('/api/v2/settings/tokens', { token })).status, 200, 'bound all the same');
  });

  await t.test('an unattested key never opens the step-up', async () => {
    const own = selfSigned();
    const { token } = await signIn(own.chain);
    const step = await call('/api/v2/device/step/challenge', { token, key: own.privateKey, body: { action: 'admin' } });
    assert.deepEqual([step.status, step.body.code], [403, 'device_key_missing']);
    const r = await deposit((await signIn()).token, selfSigned, 'step');
    assert.deepEqual([r.status, r.body.attestation?.reason], [400, 'no_attestation']);
  });
});
