/**
 * The step-up protection of the app on the real server (dist/server.js): an app token
 * only gets to voucher PIN and administration with a signature of the
 * device key over a one-time challenge. The browser session stays
 * with the password. An access without a device key reaches the voucher
 * steps with a step-up proof instead, which opens the same window (revealApproval.ts).
 *
 * Counter-checks (measured 09.11.2026):
 *   A  in server.ts `app.use('/api/v2', stepProtectionAtEntry)` deleted →
 *      red: “without a device key …” (plain text 200 instead of 403)
 *   B  in requireAdmin again `next()` instead of requireApproval() → red:
 *      “administrator routes …” (/admin/cache-ttl 200 without approval)
 *   C  in resolveOne() the signature not checked (`passt = true`) → red:
 *      “a foreign signature …”
 *   D  in nachricht() the action left out → red: “a challenge is only good
 *      for its action”
 *   E  in createKey() the deadline multiplied by a thousand → red: “an old access …”
 *      (with a nonce from back then; without it createNonce() already holds)
 *   F  in depositKey() `takeNonce` skipped → red: “a chain with a foreign
 *      or used challenge …”
 *   G  in familyKey() `(attested OR NOW() < $3)` deleted → red: “a key
 *      without attestation applies until the cutoff date …”
 *   H  in familyQrNonce() `from_qr` deleted and newNonce() always new → red: “an access
 *      from QR pairing …”
 *   I  in routes/api/settings.ts POST /settings without freigegeben() → red:
 *      “every administrator path …” (POST /settings without approval 200); the same per
 *      path for smtp-test, einrichtung and quelle-testen with `access: 'login'`
 *      instead of `'admin'`, for import and instructions without freigegeben()
 *   J  in /settings/raw `isAdmin(req)` instead of asAdmin() → red:
 *      „ohne Freigabe zeigt /settings/raw nur Kontowerte“
 *   K  (14.11.2026) in depositKey() `if (!widerrufen) return …` deleted and
 *      `widerrufen ?? new Set()` passed → red: “without a fresh revocation list …”;
 *      `widerrufen: new Set()` (list never checked) → red in the same test
 *   L  (15.11.2026) three lines at once: in startup/app.ts the refusal for `/` at the end
 *      deleted, stepProtectionAtEntry again with the regexes `^…$` on req.path and
 *      in contractRouter the check of res.locals.schritt deleted → red: „auch anders
 *      geschrieben …“ (klartext/, DELETE vouchers/n/ and zweiter-faktor/einrichten/ 200). Each line
 *      alone catches the other two (contract-spelling-db, contract-endpoint).
 *   M  (08.12.2026) in stepGuard released() the pass for keyless voucher steps
 *      deleted → red: “without a device key an app token reveals vouchers only with
 *      a proof …” (403 device_key_missing instead of the step-up refusal); the pass
 *      for every action → red in the same test (second factor no longer 403); in
 *      requireRevealApproval() the proof skipped → red in the same test (PIN 200
 *      without proof); openProvenApproval() not called → red: “… then stays open”.
 *   O  (02.01.2027, patch) POST /settings/import without requireAdminStepUp() → red: “every administrator path …”
 *   N  CHALLENGE_FORM not checked in resolveOne() → red: “text that cannot be a challenge …” (500)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { X509Certificate } = require('node:crypto');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const auth = _req('src/account/deviceAuth/deviceToken.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const { until } = require('../helpers/time');
const { adminWithFactor } = require('../helpers/admin');
const { deviceKeys, signIt, releaseDevice, deposit } = require('../helpers/device');
const attestation = require('../helpers/attestation');
const repo = require('../helpers/sources').testArea('devices').deviceKeys;
const { pairQr } = require('../helpers/qr');
const { freePort } = require('../helpers/server');

test('step-up protection on the server', { concurrency: 1, timeout: 180_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `schritt_${process.pid}`,
    CHEF = `schrittchef_${process.pid}`,
    PASS = 'Schritt-Schutz-7x';
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, CHEF]]);
  /** @param {string} name @param {boolean} admin */
  const create = async (name, admin) =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin)
    VALUES ($1, $2, $3, true, true, $4) RETURNING id`,
        [name, `${name}@example.org`, bcrypt.hashSync(PASS, 4), admin],
      )
    ).id;
  const uid = await create(NAME, false),
    chefId = await create(CHEF, true);
  const codes = await adminWithFactor(_req, chefId);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, chefId]]);
    await db.pool.end().catch(() => {});
  });

  const port = await freePort();
  const srv = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DATABASE_URL: URL_DB,
      SESSION_SECRET: 'schrittschutz-test-geheimnis-lang-genug-1234',
      PORT: String(port),
      TRUST_PROXY: 'false',
      ROLE: 'web',
      APP_BASE_URL: `http://127.0.0.1:${port}`,
      ...attestation.ENVIRONMENT,
    },
  });
  let log = '';
  srv.stdout.on('data', d => {
    log += d;
  });
  srv.stderr.on('data', d => {
    log += d;
  });
  t.after(async () => {
    srv.kill('SIGTERM');
    await until(() => srv.exitCode !== null || srv.signalCode !== null, 4000);
    if (srv.exitCode === null && srv.signalCode === null) srv.kill('SIGKILL');
  });
  const basis = `http://127.0.0.1:${port}`;
  await until(
    async () => (await fetch(`${basis}/api/v2/health/live`).catch(() => /** @type {null} */ (null))) !== null,
    60_000,
  );

  /** @param {string} route
   * @param {{ method?: string, token?: string, cookie?: string, body?: unknown }} [o]
   */
  const callFn = async (route, o = {}) => {
    const r = await fetch(basis + '/api/v2' + route, {
      method: o.method || 'GET',
      headers: {
        'content-type': 'application/json',
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.cookie ? { cookie: o.cookie, origin: basis } : {}),
      },
      ...(o.body ? { body: JSON.stringify(o.body) } : {}),
    });
    return { status: r.status, head: r.headers, body: await r.json().catch(() => /** @type {null} */ (null)) };
  };
  /** @param {string} name */
  const signIn = async (name, extra = {}) => {
    const a = await callFn('/auth/login', {
      method: 'POST',
      body: { username: name, password: PASS, never_expires: true, ...extra },
    });
    assert.equal(a.status, 200, `${JSON.stringify(a.body)}\n${log}`);
    return a;
  };
  const token = (await signIn(NAME)).body.token;
  const fresh = await callFn('/vouchers', {
    method: 'POST',
    token,
    body: { number: '6006491234567890', pin: '4321', amount: 25, currency: 'CHF' },
  });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  const gid = fresh.body.voucher?.id ?? (await db.get('SELECT id FROM vouchers WHERE user_id = $1', [uid])).id;
  const plaintext = (/** @type {object} */ o) =>
    callFn(`/vouchers/${gid}/plaintext`, { method: 'POST', body: { password: PASS }, ...o });
  /** @type {{ privateKey: import('node:crypto').KeyObject; public_key: string; }} */
  let device;

  await t.test('without a device key an app token reveals vouchers only with a proof, then stays open', async () => {
    // A token of its own: the window it opens must not leak into the key tests below.
    const keyless = (await signIn(NAME)).body.token;
    const bare = await plaintext({ token: keyless, body: {} });
    assert.deepEqual([bare.status, bare.body.code, bare.body.step_up], [400, 'current_password_required', 'password']);
    const wrong = await plaintext({ token: keyless, body: { password: 'falsch' } });
    assert.deepEqual([wrong.status, wrong.body.code], [400, 'current_password_wrong']);
    const r = await plaintext({ token: keyless });
    assert.deepEqual([r.status, r.body.pin], [200, '4321'], JSON.stringify(r.body));
    const again = await plaintext({ token: keyless, body: {} });
    assert.deepEqual([again.status, again.body.pin], [200, '4321'], 'the window carries the next reveal');
    const all = await callFn('/vouchers/export/pdf-grant', { method: 'POST', token: keyless, body: {} });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    const other = await plaintext({ token, body: {} });
    assert.equal(other.status, 400, 'the window belongs to one access');
    const c = await callFn('/device/step/challenge', { method: 'POST', token, body: { action: 'voucher' } });
    assert.deepEqual([c.status, c.body.code], [403, 'device_key_missing']);
    for (const route of ['/auth/second-factor/codes', '/auth/second-factor/setup']) {
      const x = await callFn(route, { method: 'POST', token, body: { password: PASS, code: '123456' } });
      assert.deepEqual([x.status, x.body.code], [403, 'device_key_missing'], route);
    }
  });

  await t.test('without a fresh revocation list or with a revoked chain the server accepts no key', async () => {
    /** @param {string} reason */
    const attempt = async reason => {
      const h = await deposit(callFn, (await signIn(NAME)).body.token);
      assert.deepEqual([h.response.status, h.response.body.code], [400, 'device_key_attestation'], reason);
      await until(() => log.includes(`rejected: ${reason}`), 5000);
      assert.match(log, new RegExp(`rejected: ${reason}`));
      log = '';
    };
    await db.run("DELETE FROM run_state WHERE key = 'attestation_widerruf'");
    await attempt('revocation_list_missing');
    await attestation.storeRevocationList(db, [], new Date(Date.now() - 8 * 86_400_000));
    await attempt('revocation_list_missing');
    const root = new X509Certificate(attestation.ROOT_CERT.certBytes);
    await attestation.storeRevocationList(db, ['1', root.serialNumber.toLowerCase().replace(/^0+/, '')]);
    await attempt('revoked');
    await attestation.storeRevocationList(db, ['1']);
  });

  await t.test('the key applies once per access; another one is not pushed in later', async () => {
    const h = await deposit(callFn, token);
    assert.equal(h.response.status, 200, JSON.stringify(h.response.body));
    device = h.key;
    const otherOne = await deposit(callFn, token);
    assert.deepEqual([otherOne.response.status, otherOne.response.body.code], [409, 'device_key_exists']);
    const withoutChain = await callFn('/device/key', {
      method: 'POST',
      token,
      body: { public_key: device.public_key },
    });
    assert.deepEqual(
      [withoutChain.status, withoutChain.body.code],
      [400, 'device_key_attestation'],
      'A key without attestation (older app) is no longer accepted',
    );
  });

  await t.test('a chain with a foreign or used challenge, from software or a foreign root is rejected', async () => {
    const fresh = (await signIn(NAME)).body.token;
    /** @param {string[]} chain */
    const sendIt = chain => callFn('/device/key', { method: 'POST', token: fresh, body: { chain } });
    const foreignChallenge = attestation.chain({ challenge: Buffer.alloc(32, 1) });
    assert.deepEqual([(await sendIt(foreignChallenge.chain)).body.code], ['device_key_attestation']);
    for (const o of [{ confidence: 0 }, { root: attestation.newRoot('Fremd') }, { pkg: 'com.boese.app' }]) {
      const n = (await callFn('/device/key/nonce', { method: 'POST', token: fresh, body: {} })).body.nonce;
      const r = await sendIt(attestation.chain({ challenge: Buffer.from(n, 'base64url'), ...o }).chain);
      assert.deepEqual([r.status, r.body.code], [400, 'device_key_attestation'], JSON.stringify(o));
    }
    const ok = await deposit(callFn, fresh);
    assert.equal(ok.response.status, 200, JSON.stringify(ok.response.body));
    const twice = await callFn('/device/key', {
      method: 'POST',
      token: (await signIn(NAME)).body.token,
      body: { chain: attestation.chain({ challenge: Buffer.from(ok.nonce, 'base64url') }).chain },
    });
    assert.equal(twice.body.code, 'device_key_attestation', 'The nonce is valid once and only for its family');
  });

  await t.test('a key without attestation applies until the cutoff date and gives way to an attested one', async () => {
    const previous = (await signIn(NAME)).body.token;
    const row = await db.get(
      `SELECT user_id AS uid, date_trunc('milliseconds', created_at) AS since FROM api_tokens
      WHERE token = $1`,
      [auth.tokenDigest(previous)],
    );
    const f = { uid: row.uid, since: row.since.toISOString() };
    await db.run('INSERT INTO device_keys (user_id, token_family, public_key) VALUES ($1, $2, $3)', [
      f.uid,
      f.since,
      deviceKeys().public_key,
    ]);
    assert.equal(
      (await plaintext({ token: previous })).body.code,
      'step_approval_required',
      'before the cut-off date it is valid',
    );
    assert.equal(await repo.familyKey(f, new Date(Date.now() - 1000)), null, 'after the cut-off date no longer');
    const h = await deposit(callFn, previous);
    assert.equal(h.response.status, 200, JSON.stringify(h.response.body));
    assert.deepEqual(await repo.familyKeyEntry(f), { public_key: h.key.public_key, attested: true });
    assert.equal(await repo.familyKey(f, new Date(0)), h.key.public_key);
  });

  await t.test('an access from QR pairing only stores with the nonce of its collection', async () => {
    const session = (await signIn(NAME, { without_token: true })).head.get('set-cookie').split(';')[0];
    const qr = await callFn('/auth/qr-token', { method: 'POST', cookie: session, body: { password: PASS } });
    assert.equal(qr.status, 200, JSON.stringify(qr.body));
    /** @param {unknown} body
     * @param {string} p
     * @param {{ cookie?: string }} head
     */
    const post = (p, body, head) => callFn('/auth' + p, { method: 'POST', body, cookie: head.cookie });
    const a = await pairQr(post, qr.body, { cookie: session });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.match(a.body.key_nonce, /^[\w-]{43}$/);
    for (let i = 0; i < 2; i++) {
      const n = await callFn('/device/key/nonce', { method: 'POST', token: a.body.token, body: {} });
      assert.equal(n.body.nonce, a.body.key_nonce, 'no second nonce next to the one from the pickup');
    }
    const h = await deposit(callFn, a.body.token);
    assert.equal(h.response.status, 200, JSON.stringify(h.response.body));
  });

  await t.test(
    'even written differently a bound app token without approval does not get to PIN, deletion or codes',
    async () => {
      const open = [];
      for (const [method, route] of [
        ['POST', `/vouchers/${gid}/plaintext`],
        ['POST', `/vouchers/${gid}/pdf-grant`],
        ['POST', '/vouchers/export/pdf-grant'],
        ['DELETE', `/vouchers/${gid}`],
        ['POST', '/auth/second-factor/codes'],
        ['POST', '/auth/second-factor/setup'],
      ]) {
        const exact = await callFn(route, { method, token, body: { password: PASS, code: '123456' } });
        assert.deepEqual([exact.status, exact.body.code], [403, 'step_approval_required'], `${method} ${route}`);
        const large = route.replace(/[a-z-]+$/, x => x.toUpperCase());
        for (const anders of [`${route}/`, `${route}//`, `${route}%2F`, large]) {
          const r = await callFn(anders, { method, token, body: { password: PASS, code: '123456' } });
          if (r.status < 400 || ![403, 404, 400].includes(r.status)) open.push(`${method} ${anders} → ${r.status}`);
        }
      }
      assert.deepEqual(open, []);
      assert.ok(await db.get('SELECT 1 FROM vouchers WHERE id = $1', [gid]), 'the voucher is still there');
    },
  );

  await t.test('with a key but without approval: still closed', async () => {
    const r = await plaintext({ token });
    assert.deepEqual([r.status, r.body.code], [403, 'step_approval_required']);
  });

  await t.test('a foreign signature opens nothing, and the challenge is used up afterwards', async () => {
    const c = await callFn('/device/step/challenge', { method: 'POST', token, body: { action: 'voucher' } });
    assert.equal(c.status, 200);
    const foreign = await callFn('/device/step/approval', {
      method: 'POST',
      token,
      body: { challenge: c.body.challenge, signature: signIt(deviceKeys().privateKey, c.body.message) },
    });
    assert.deepEqual([foreign.status, foreign.body.code], [400, 'step_signature_invalid']);
    const subsequent = await callFn('/device/step/approval', {
      method: 'POST',
      token,
      body: { challenge: c.body.challenge, signature: signIt(device.privateKey, c.body.message) },
    });
    assert.equal(subsequent.status, 400, 'A challenge is valid exactly once');
    assert.equal((await plaintext({ token })).status, 403);
  });

  await t.test('text that cannot be a challenge is refused like a wrong one, not with an error', async () => {
    for (const challenge of ['\0', `${'a'.repeat(42)}\0`, 'John Doe']) {
      const r = await callFn('/device/step/approval', {
        method: 'POST',
        token,
        body: { challenge, signature: 'QUJD' },
      });
      assert.deepEqual([r.status, r.body.code], [400, 'step_signature_invalid'], JSON.stringify(challenge));
    }
  });

  await t.test('a challenge is only good for its action', async () => {
    const c = await callFn('/device/step/challenge', { method: 'POST', token, body: { action: 'admin' } });
    const reinterpreted = c.body.message.replace('\nadmin\n', '\nvoucher\n');
    assert.notEqual(reinterpreted, c.body.message);
    const r = await callFn('/device/step/approval', {
      method: 'POST',
      token,
      body: { challenge: c.body.challenge, signature: signIt(device.privateKey, reinterpreted) },
    });
    assert.equal(r.status, 400);
    // Correctly signed it opens the administration, not the vouchers.
    await releaseDevice(callFn, token, 'admin', device);
    assert.equal((await plaintext({ token })).status, 403);
  });

  await t.test('after approval the PIN; expired closed again; another access has its own', async () => {
    await releaseDevice(callFn, token, 'voucher', device);
    const r = await plaintext({ token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.pin, '4321');
    const secondOne = (await signIn(NAME)).body.token;
    assert.equal((await deposit(callFn, secondOne)).response.status, 200);
    assert.equal(
      (await plaintext({ token: secondOne })).body.code,
      'step_approval_required',
      'The approval applies to the token family, not the account',
    );
    await db.run(`UPDATE step_up_approvals SET until_at = NOW() - INTERVAL '1 second' WHERE user_id = $1`, [uid]);
    assert.equal((await plaintext({ token })).body.code, 'step_approval_required');
  });

  await t.test('an old access can no longer store a key', async () => {
    const previous = (await signIn(NAME)).body.token;
    await db.run(`UPDATE api_tokens SET created_at = NOW() - INTERVAL '1 hour' WHERE token = $1`, [
      auth.tokenDigest(previous),
    ]);
    const n = await callFn('/device/key/nonce', { method: 'POST', token: previous, body: {} });
    assert.deepEqual([n.status, n.body.code], [403, 'device_key_deadline']);
    // Even a nonce from back then does not help: it expires with the deadline of the family.
    const oldNonce = Buffer.alloc(32, 9);
    await db.run(
      `INSERT INTO device_nonces (nonce, user_id, token_family, expires_at) SELECT $2, user_id,
       date_trunc('milliseconds', created_at), NOW() + INTERVAL '1 hour' FROM api_tokens WHERE token = $1`,
      [auth.tokenDigest(previous), oldNonce.toString('base64url')],
    );
    const r = await callFn('/device/key', {
      method: 'POST',
      token: previous,
      body: { chain: attestation.chain({ challenge: oldNonce }).chain },
    });
    assert.deepEqual([r.status, r.body.code], [403, 'device_key_deadline']);
  });

  await t.test('the browser session stays with the password', async () => {
    const a = await signIn(NAME, { without_token: true });
    const keks = a.head.get('set-cookie').split(';')[0];
    const r = await plaintext({ cookie: keks });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const c = await callFn('/device/step/challenge', { method: 'POST', cookie: keks, body: { action: 'voucher' } });
    assert.deepEqual([c.status, c.body.code], [403, 'app_token_only']);
  });

  await t.test('administrator routes of an app token only after the approval “verwaltung”', async () => {
    const full = (await signIn(CHEF, { scope: 'voll', code: codes.shift() })).body.token;
    const prior = await callFn('/admin/cache-ttl', { token: full });
    assert.deepEqual([prior.status, prior.body.code], [403, 'device_key_missing']);
    const h = await deposit(callFn, full);
    assert.equal(h.response.status, 200, JSON.stringify(h.response.body));
    const s = h.key;
    assert.equal((await callFn('/auth/users', { token: full })).body.code, 'step_approval_required');
    await releaseDevice(callFn, full, 'voucher', s);
    assert.equal(
      (await callFn('/admin/cache-ttl', { token: full })).status,
      403,
      'Approving the vouchers opens no administration',
    );
    await releaseDevice(callFn, full, 'admin', s);
    assert.equal((await callFn('/admin/cache-ttl', { token: full })).status, 200);
    assert.equal((await callFn('/auth/users', { token: full })).status, 200);
  });

  await t.test('every administrator path in settings and instructions requires the approval “verwaltung”', async () => {
    const full = (await signIn(CHEF, { scope: 'voll', code: codes.shift() })).body.token;
    await db.run(`INSERT INTO global_settings (key, value) VALUES ('smtp_host', 'mail.schritt.example')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    await db.run(`DELETE FROM global_settings WHERE key IN ('einrichtung_erledigt', 'default_price_condition')`);
    const restoreIt = async (/** @type {Record<string, string>} */ proof = {}) => {
      const form = new FormData();
      for (const [name, value] of Object.entries(proof)) form.append(name, value);
      const file = JSON.stringify({ version: '3.0', global: { default_price_condition: 'U' }, user_settings: {} });
      form.append('file', new Blob([file], { type: 'application/json' }), 'k.json');
      const r = await fetch(`${basis}/api/v2/settings/import`, {
        method: 'POST',
        headers: { authorization: `Bearer ${full}` },
        body: form,
      });
      return { status: r.status, body: await r.json().catch(() => /** @type {null} */ (null)) };
    };
    const pathList = {
      // Global values also take a fresh proof (admin-step-up-db); here only the device approval is the subject.
      'POST /settings': () =>
        callFn('/settings', {
          method: 'POST',
          token: full,
          body: { default_price_condition: 'N', code: codes.shift() },
        }),
      'POST /settings/import': () => restoreIt({ code: String(codes.shift()) }),
      'POST /settings/smtp-test': () => callFn('/settings/smtp-test', { method: 'POST', token: full, body: {} }),
      'GET /settings/setup': () => callFn('/settings/setup', { token: full }),
      'POST /settings/setup/complete': () =>
        callFn('/settings/setup/complete', { method: 'POST', token: full, body: {} }),
      'POST /settings/test-source': () =>
        callFn('/settings/test-source', { method: 'POST', token: full, body: { source: 'keine' } }),
      'POST /sets/:setNumber/instructions': () =>
        callFn('/sets/10001-1/instructions', { method: 'POST', token: full, body: {} }),
    };
    // Since the attestation the app stores the key with a chain (helpers/device.js).
    const h = await deposit(callFn, full);
    assert.equal(h.response.status, 200, JSON.stringify(h.response.body));
    const s = h.key;
    for (const [route, callIt] of Object.entries(pathList)) {
      const r = await callIt();
      assert.deepEqual([r.status, r.body?.code], [403, 'step_approval_required'], `${route} without approval`);
    }
    assert.equal(
      (await db.get(`SELECT value FROM global_settings WHERE key = 'default_price_condition'`))?.value,
      undefined,
      'without approval nothing is written',
    );
    const without = await callFn('/settings/raw', { token: full });
    assert.equal(without.status, 200);
    assert.equal(
      without.body.settings.smtp_host,
      undefined,
      'without approval /settings/raw only shows account values',
    );
    const owned = await callFn('/settings', { method: 'POST', token: full, body: { language: 'de' } });
    assert.equal(owned.status, 200, 'the own values need no approval');

    await releaseDevice(callFn, full, 'admin', s);
    // The device approval alone is not the proof: as with POST /settings, the file writes values for everyone.
    for (const proof of [{}, { code: '000000' }, { passkey: '{"id":"x"}' }]) {
      const r = await restoreIt(proof);
      assert.ok(r.status >= 400 && r.body?.step_up, `import with ${JSON.stringify(proof)}: ${JSON.stringify(r)}`);
    }
    assert.equal((await restoreIt({ passkey: 'x' })).status, 400, 'a passkey answer that is no JSON');
    assert.equal(
      (await db.get(`SELECT value FROM global_settings WHERE key = 'default_price_condition'`))?.value,
      undefined,
      'without a proof the import writes nothing',
    );
    /** @type {Record<string, unknown[]>} */
    const expected = {
      'POST /settings': [200, undefined],
      'POST /settings/import': [200, undefined],
      'POST /settings/smtp-test': [400, 'smtp_not_configured'],
      'GET /settings/setup': [200, undefined],
      'POST /settings/setup/complete': [200, undefined],
      'POST /settings/test-source': [400, 'source_unknown'],
      'POST /sets/:setNumber/instructions': [202, undefined],
    };
    for (const [route, callIt] of Object.entries(pathList)) {
      const r = await callIt();
      assert.deepEqual([r.status, r.body?.code], expected[route], `${route} with approval: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await db.get(`SELECT value FROM global_settings WHERE key = 'einrichtung_erledigt'`))?.value, '1');
    assert.equal((await callFn('/settings/raw', { token: full })).body.settings.smtp_host, 'mail.schritt.example');
  });
});
