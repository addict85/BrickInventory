/**
 * Device-bound app tokens on the real middleware chain (testServer): once a token family has registered a
 * request key, every bearer request needs a proof signed with it (X-Request-Proof, src/devices/requestProof.ts)
 * over method, path with query, time, nonce, body digest and token. Families without a key (released apps)
 * keep working unsigned. Rotation is part of it: a copied token cannot extend itself.
 *
 * Counter-checks (measured 12.12.2026, each on its own):
 *   A  in proofRefusal() `missing` passed as null → red: "a bound family is refused without a proof"
 *      (200 instead of 401) and "rotation of a bound family needs the proof"
 *   B  app.use(bodyDigestTap) removed in startup/app.ts → red: "a valid proof …" (every signed request
 *      with a body 401: the server cannot see the digest, so it fails closed)
 *   C  bodyProofHolds() always true → red: "the body must be the one signed" (JSON and multipart 200/400
 *      instead of 401)
 *   D  takeProofNonce() not called in checkRequestProof() → red: "a proof applies once"
 *   E  in routes/auth.ts the proof check of rotate-token deleted → red: "rotation of a bound family …"
 *   F  the time window check in checkRequestProof() deleted → red: "a proof outside the time window …"
 *   G  in depositRequestKey() lockRequired `true` (as the step key) → red: "the request key registers …"
 *      (400 device_key_attestation: the request key has no lock requirement)
 *   H  in depositRequestKey() the branch for an existing key skipped and in createRequestKey()
 *      `DO UPDATE SET public_key = EXCLUDED.public_key` instead of DO NOTHING → red: "a second key does not
 *      replace the first" (200, and the old key no longer signs)
 *   I  in contractRouter the proof check before the handler deleted → red: "the body must be the one signed"
 *      (the large multipart body, still flowing at the entrance, reaches the route: 422 instead of 401)
 *   J  (12.12.2026) in proofMessage() version 2 without the Content-Type line → red: "version 2 signs the
 *      Content-Type" (the valid v2 proof 401 instead of 200)
 *   K  (12.12.2026) readProof() drops `v` (every proof read as version 1) → red: "version 2 signs …"
 *      (a valid v2 proof 401 request_proof_invalid)
 *   N  (17.12.2026) bindAtSignIn() not called in routes/auth.ts → red: "a request key sent with the sign-in …"
 *      (request_key_bound missing); bindNonceHolds() always true → red: the same test (“a forged bind nonce”)
 *   O  (17.12.2026) unboundFamilies() without the NOT EXISTS on request_keys → red: “the bound access counts as
 *      unbound”
 *   M  (17.12.2026) versionAccepted() always true → red: "version 2 signs …" (“v1 from API level 3” 200)
 *   L  (15.12.2026) imageUser() asking requestUserId() again after the guard (as before) → red: "a valid proof
 *      also opens images …" (/images 401 instead of 404: the second check spends the proof's nonce again)
 *   P  (20.12.2026) proofSignatureHolds() checking only the raw target (equivalentTargets() returning [target])
 *      → red: "a query a proxy decoded still matches the signed one" (401 request_proof_invalid instead of 404),
 *      measured; a variant that names another value → red: the same test's second case (404 instead of 401),
 *      not yet measured
 *   Q  (26.12.2026) proofMessage() version 3 without the origin line → red: "version 3 signs the server's origin …"
 *      (the app's proof 401, one for no address 200)
 *   R  (26.12.2026) proofOrigin() left out of GET /auth/me → red: the same test (nothing announced)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash, randomBytes, sign } = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, environment } = require('../helpers/sources');
const attestation = require('../helpers/attestation');
environment({ APP_BASE_URL: 'http://localhost', ...attestation.ENVIRONMENT });
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

/** @param {Buffer | string} b */
const sha256 = b => createHash('sha256').update(b);

/**
 * As the app signs it (ServerGuard, RequestSigning.kt); `v: 2` adds the Content-Type as the last line,
 * `v: 3` the server's origin after it.
 * @param {import('node:crypto').KeyObject} key
 * @param {{ method: string, target: string, token: string, body?: Buffer, ts?: number, nonce?: string,
 *   v?: 2 | 3, contentType?: string, origin?: string }} o
 */
function proof(
  key,
  {
    method,
    target,
    token,
    body = Buffer.alloc(0),
    ts = Math.floor(Date.now() / 1000),
    nonce,
    v,
    contentType = '',
    origin = '',
  },
) {
  const n = nonce ?? randomBytes(18).toString('base64url');
  const digest = sha256(body).digest('base64url');
  const lines = [method, target, ts, n, digest, sha256(token).digest('hex')];
  const more = v === 3 ? [contentType, origin] : v === 2 ? [contentType] : [];
  const message = [`BrickInventory-Request/${v ?? 1}`, ...lines, ...more].join('\n');
  const sig = sign('sha256', Buffer.from(message, 'utf8'), { key, dsaEncoding: 'der' }).toString('base64');
  return `${v ? `v=${v};` : ''}ts=${ts};nonce=${n};body=${digest};sig=${sig}`;
}

test('device-bound app tokens', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `anfrage_${process.pid}`;
  const PASS = 'Anfrage-Signatur-9';
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  await attestation.storeRevocationList(db);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, $2, true, true) RETURNING id`,
      [NAME, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: {}, t });

  /**
   * @param {string} target
   * @param {{ method?: string, token?: string, body?: string | Buffer, type?: string, proofHeader?: string, appApi?: number }} [o]
   * @returns {Promise<{status: number, code: string | undefined, body: any}>}
   */
  const call = async (target, { method = 'GET', token, body, type = 'application/json', proofHeader, appApi } = {}) => {
    const r = await fetch(base + target, {
      method,
      headers: {
        ...(appApi !== undefined ? { 'x-app-api': String(appApi) } : {}),
        ...(body !== undefined ? { 'content-type': type } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(proofHeader ? { 'x-request-proof': proofHeader } : {}),
      },
      ...(body !== undefined ? { body: typeof body === 'string' ? body : new Uint8Array(body) } : {}),
    });
    const json = await r.json().catch(() => /** @type {null} */ (null));
    return { status: r.status, code: json?.code, body: json };
  };
  const signIn = async () => {
    const r = await call('/api/v2/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: NAME, password: PASS, label: 'Probe' }),
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.token;
  };
  /** @param {import('node:crypto').KeyObject} key @param {string} token @param {string} target
   * @param {{ method?: string, body?: string, proof?: { ts: number; } }} [o]
   */
  const signed = (key, token, target, o = {}) => {
    const method = o.method ?? 'GET';
    const body = o.body === undefined ? undefined : Buffer.from(o.body);
    return call(target, {
      ...o,
      method,
      token,
      body,
      proofHeader: proof(key, { method, target, token, body, ...o.proof }),
    });
  };
  /** Nonce, chain, deposit; [signer] signs both calls once the family is bound.
   * @param {string} token
   * @param {import('node:crypto').KeyObject} [signer]
   */
  const register = async (token, signer) => {
    /** @param {string} target @param {string} [body] */
    const post = (target, body) =>
      signer ? signed(signer, token, target, { method: 'POST', body }) : call(target, { method: 'POST', token, body });
    const n = await post('/api/v2/device/key/nonce');
    assert.equal(n.status, 200, JSON.stringify(n.body));
    const k = attestation.chain({ challenge: Buffer.from(n.body.nonce, 'base64url'), withoutLock: true });
    const r = await post('/api/v2/device/key', JSON.stringify({ chain: k.chain, purpose: 'request' }));
    return { r, key: k.privateKey };
  };
  const unbound = await signIn();
  const bound = await signIn();
  const { r: registered, key } = await register(bound);

  await t.test('the request key registers without a lock requirement', () => {
    assert.equal(registered.status, 200, JSON.stringify(registered.body));
  });

  await t.test('a request key sent with the sign-in binds the new family in the same request', async () => {
    const overview = () =>
      _req('src/infra/accountContext.js').inSystemContext('Test', () =>
        require('../helpers/sources').testServices().devices.bindingOverview(),
      );
    const before = await overview();
    assert.equal(before.required_from, null, 'outside production no default day');
    const n = await call('/api/v2/auth/bind-nonce', { method: 'POST' });
    assert.equal(n.status, 200, JSON.stringify(n.body));
    const k = attestation.chain({ challenge: Buffer.from(n.body.nonce, 'base64url'), withoutLock: true });
    const login = await call('/api/v2/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: NAME, password: PASS, label: 'Inline', request_key: { chain: k.chain } }),
    });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.request_key_bound, true);
    const unsigned = await call('/api/v2/storage/locations', { token: login.body.token });
    assert.deepEqual([unsigned.status, unsigned.code], [401, 'request_proof_required'], 'bound from the first request');
    assert.equal((await signed(k.privateKey, login.body.token, '/api/v2/storage/locations')).status, 200);
    assert.equal((await overview()).unbound_families, before.unbound_families, 'the bound access counts as unbound');
    // A challenge the server did not sign binds nothing; the sign-in itself still succeeds.
    const forged = attestation.chain({ challenge: randomBytes(40), withoutLock: true });
    const plain = await call('/api/v2/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: NAME, password: PASS, label: 'Inline', request_key: { chain: forged.chain } }),
    });
    assert.equal(plain.status, 200, JSON.stringify(plain.body));
    assert.equal(plain.body.request_key_bound, false, 'a forged bind nonce');
    assert.equal((await call('/api/v2/storage/locations', { token: plain.body.token })).status, 200);
    assert.equal((await overview()).unbound_families, before.unbound_families + 1, 'the unbound access is not counted');
  });

  await t.test('a family without a request key keeps working unsigned, rotation included', async () => {
    assert.equal((await call('/api/v2/storage/locations', { token: unbound })).status, 200);
    const swap = await call('/api/v2/auth/rotate-token', { method: 'POST', token: unbound });
    assert.equal(swap.status, 200, JSON.stringify(swap.body));
    assert.equal((await call('/api/v2/storage/locations', { token: swap.body.token })).status, 200);
  });

  await t.test('a bound family is refused without a proof, on every bearer path', async () => {
    for (const target of ['/api/v2/storage/locations', '/api/v2/auth/me', `/data/uploads/${uid}/x.pdf`]) {
      const r = await call(target, { token: bound });
      assert.equal(r.status, 401, `${target}: ${JSON.stringify(r.body)}`);
      assert.equal(r.code, 'request_proof_required', target);
    }
  });

  await t.test('a valid proof lets the request through, with and without a body', async () => {
    assert.equal((await signed(key, bound, '/api/v2/storage/locations?owner=')).status, 200);
    assert.equal((await signed(key, bound, '/api/v2/auth/me')).status, 200);
    const created = await signed(key, bound, '/api/v2/storage/locations', {
      method: 'POST',
      body: JSON.stringify({ name: 'Signiert' }),
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
  });

  await t.test('a valid proof also opens images and files', async () => {
    for (const target of ['/images/sets/none.jpg', `/data/uploads/${uid}/x.pdf`]) {
      const r = await signed(key, bound, target);
      assert.equal(r.status, 404, `${target}: ${JSON.stringify(r.body)}`);
    }
  });

  await t.test('a query a proxy decoded still matches the signed one', async () => {
    // The app signs the query as Java's URLEncoder writes it; a reverse proxy in front may decode it.
    const signedTarget = '/images/sets/none.jpg?url=https%3A%2F%2Fcdn.rebrickable.com%2Fa+b.jpg&thumb=1';
    const header = () => proof(key, { method: 'GET', target: signedTarget, token: bound });
    const decoded = await call('/images/sets/none.jpg?url=https://cdn.rebrickable.com/a%20b.jpg&thumb=1', {
      token: bound,
      proofHeader: header(),
    });
    assert.equal(decoded.status, 404, JSON.stringify(decoded.body));
    const other = await call('/images/sets/none.jpg?url=https://cdn.rebrickable.com/c.jpg&thumb=1', {
      token: bound,
      proofHeader: header(),
    });
    assert.deepEqual([other.status, other.code], [401, 'request_proof_invalid']);
  });

  await t.test('the body must be the one signed', async () => {
    const r = await call('/api/v2/storage/locations', {
      method: 'POST',
      token: bound,
      body: JSON.stringify({ name: 'Untergeschoben' }),
      proofHeader: proof(key, {
        method: 'POST',
        target: '/api/v2/storage/locations',
        token: bound,
        body: Buffer.from(JSON.stringify({ name: 'Signiert' })),
      }),
    });
    assert.deepEqual([r.status, r.code], [401, 'request_proof_invalid']);
    // multipart reaches the route only after multer: the check before the handler holds it.
    /** @param {string} b */
    const form = b => `--g\r\ncontent-disposition: form-data; name="file"; filename="a.xml"\r\n\r\n${b}\r\n--g--\r\n`;
    const multipart = { method: 'POST', type: 'multipart/form-data; boundary=g' };
    const tampered = await call('/api/v2/wanted-list/import/xml', {
      ...multipart,
      token: bound,
      body: form('<INVENTORY></INVENTORY>'),
      proofHeader: proof(key, {
        method: 'POST',
        target: '/api/v2/wanted-list/import/xml',
        token: bound,
        body: Buffer.from(form('<INVENTORY><ITEM/></INVENTORY>')),
      }),
    });
    assert.deepEqual([tampered.status, tampered.code], [401, 'request_proof_invalid']);
    // Large enough that the body still flows when the proof is checked: then the route itself holds it.
    const padding = ' '.repeat(512 * 1024);
    const late = await call('/api/v2/wanted-list/import/xml', {
      ...multipart,
      token: bound,
      body: form(`<INVENTORY></INVENTORY>${padding}`),
      proofHeader: proof(key, {
        method: 'POST',
        target: '/api/v2/wanted-list/import/xml',
        token: bound,
        body: Buffer.from(form(`<INVENTORY><ITEM/></INVENTORY>${padding}`)),
      }),
    });
    assert.deepEqual([late.status, late.code], [401, 'request_proof_invalid']);
    const honest = await signed(key, bound, '/api/v2/wanted-list/import/xml', { ...multipart, body: form('x') });
    assert.deepEqual([honest.status, honest.code], [422, 'no_wanted_list']);
  });

  await t.test(
    "version 3 signs the server's origin; the server announces which and still takes version 2",
    async () => {
      const target = '/api/v2/auth/me';
      const me = (/** @type {{ v: 2 | 3, origin?: string }} */ o) =>
        call(target, { token: bound, proofHeader: proof(key, { method: 'GET', target, token: bound, ...o }) });
      const announced = (await me({ v: 2 })).body.token_info.request_proof_origin;
      assert.equal(announced, 'http://localhost', 'not the setting APP_BASE_URL');
      // The test server listens on 127.0.0.1 and a port of its own: what the request names as Host plays no part.
      assert.equal((await me({ v: 3, origin: announced })).status, 200);
      for (const origin of ['https://localhost', 'http://localhost:8080', 'http://elsewhere.example', '', base]) {
        const r = await me({ v: 3, origin });
        assert.deepEqual([r.status, r.code], [401, 'request_proof_invalid'], `a proof for “${origin}” holds here`);
      }
    },
  );

  await t.test('version 2 signs the Content-Type; version 1 keeps working without it', async () => {
    const target = '/api/v2/storage/locations';
    const body = JSON.stringify({ name: 'Version2' });
    const v2 = (/** @type {string} */ signedType, /** @type {string} */ sentType) =>
      call(target, {
        method: 'POST',
        token: bound,
        body,
        type: sentType,
        proofHeader: proof(key, {
          method: 'POST',
          target,
          token: bound,
          body: Buffer.from(body),
          v: 2,
          contentType: signedType,
        }),
      });
    // The app signs the header as sent, trimmed and lower-cased.
    const ok = await v2('application/json; charset=utf-8', 'Application/JSON; charset=UTF-8 ');
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const relabelled = await v2('application/json', 'text/plain');
    assert.deepEqual([relabelled.status, relabelled.code], [401, 'request_proof_invalid']);
    // Without a body there is no Content-Type: the last line stays empty.
    const get = await call(target, {
      token: bound,
      proofHeader: proof(key, { method: 'GET', target, token: bound, v: 2 }),
    });
    assert.equal(get.status, 200, JSON.stringify(get.body));
    // Version 1 does not sign the header: released apps keep working, relabelled or not.
    const v1 = await call(target, {
      method: 'POST',
      token: bound,
      body: JSON.stringify({ name: 'Version1' }),
      proofHeader: proof(key, {
        method: 'POST',
        target,
        token: bound,
        body: Buffer.from(JSON.stringify({ name: 'Version1' })),
      }),
    });
    assert.equal(v1.status, 200, JSON.stringify(v1.body));
    // An app of API level 3 always signed version 2: its version 1 proof is a copy or a forgery.
    const v1AtLevel3 = await call(target, {
      method: 'POST',
      token: bound,
      appApi: 3,
      body: JSON.stringify({ name: 'Version1b' }),
      proofHeader: proof(key, {
        method: 'POST',
        target,
        token: bound,
        body: Buffer.from(JSON.stringify({ name: 'Version1b' })),
      }),
    });
    assert.deepEqual([v1AtLevel3.status, v1AtLevel3.code], [401, 'request_proof_invalid'], 'v1 from API level 3');
    const malformed = await call(target, {
      token: bound,
      proofHeader: `v=3;${proof(key, { method: 'GET', target, token: bound })}`,
    });
    assert.deepEqual([malformed.status, malformed.code], [401, 'request_proof_invalid']);
  });

  await t.test('the proof names method and path', async () => {
    const r = await call('/api/v2/storage/locations?owner=1', {
      token: bound,
      proofHeader: proof(key, { method: 'GET', target: '/api/v2/storage/locations', token: bound }),
    });
    assert.deepEqual([r.status, r.code], [401, 'request_proof_invalid']);
  });

  await t.test('a proof applies once', async () => {
    const header = proof(key, { method: 'GET', target: '/api/v2/storage/locations', token: bound });
    assert.equal((await call('/api/v2/storage/locations', { token: bound, proofHeader: header })).status, 200);
    const again = await call('/api/v2/storage/locations', { token: bound, proofHeader: header });
    assert.deepEqual([again.status, again.code], [401, 'request_proof_invalid']);
  });

  await t.test('a proof outside the time window is refused', async () => {
    const old = await signed(key, bound, '/api/v2/storage/locations', {
      proof: { ts: Math.floor(Date.now() / 1000) - 300 },
    });
    assert.deepEqual([old.status, old.code], [401, 'request_proof_invalid']);
  });

  await t.test('a second key does not replace the first', async () => {
    const second = await register(bound, key);
    assert.equal(second.r.status, 409, JSON.stringify(second.r.body));
    const withOther = await signed(second.key, bound, '/api/v2/storage/locations');
    assert.deepEqual([withOther.status, withOther.code], [401, 'request_proof_invalid']);
  });

  await t.test('rotation of a bound family needs the proof, and the successor stays bound', async () => {
    const unsigned = await call('/api/v2/auth/rotate-token', { method: 'POST', token: bound });
    assert.deepEqual([unsigned.status, unsigned.code], [401, 'request_proof_required']);
    const swap = await signed(key, bound, '/api/v2/auth/rotate-token', { method: 'POST' });
    assert.equal(swap.status, 200, JSON.stringify(swap.body));
    const next = swap.body.token;
    assert.equal((await call('/api/v2/storage/locations', { token: next })).status, 401);
    assert.equal((await signed(key, next, '/api/v2/storage/locations')).status, 200);
    // Logout only ends the access: it stays possible without the key.
    assert.equal((await call('/api/v2/auth/logout', { method: 'POST', token: next })).status, 200);
    assert.equal((await signed(key, next, '/api/v2/storage/locations')).status, 401);
  });
});
