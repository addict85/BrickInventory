/**
 * Device binding of app guest sessions (migration 0163, src/shares/guest.ts): the app registers a public key when
 * it confirms the code; every later request of that session needs X-Request-Proof signed with it, so a guest
 * token copied off the device opens nothing. Sessions of older apps (no key) keep working, end after seven idle
 * days instead of thirty and show to the owner as `unbound_devices`; from REQUEST_PROOF_REQUIRED_FROM they end,
 * and an app confirmation without a key is refused.
 *
 * Counter-checks (17.12.2026, not yet run; each alone, then reverted):
 *   A  guestSession() without `if (s.request_key) await requireProof(…)` → red: “a bound session needs …”
 *      (200 without a proof)
 *   B  requireProof() without the nonce count (`n.count > 1`) → red: the same test (the replay is 200)
 *   C  guestSession() with SESSION_IDLE_MS for every session → red: “an unbound app session ends after seven
 *      idle days …” (200 after eight days)
 *   D  insertSession() writing NULL instead of the key → red: “a bound session needs …” (200 without a proof)
 *      and “the owner sees …” (unbound_devices 2)
 *   E  proofRequired() always false → red: “from the operator's day …” (200 and a confirmation without a key)
 *   F  guestGuard's requestFacts() passing `req.url` instead of `req.originalUrl` → red: “a bound session needs …”
 *      (the proof names /api/v2/…, the router path differs: 401 request_proof_invalid)
 *   G  requireProof() without `origin: proofOrigin(k)` → red: “a proof made for this server …” (version 3 is 401)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, randomBytes, sign } = require('node:crypto');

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
const DAY_MS = 86_400_000;
const sha256 = (/** @type {string | Buffer} */ b) => createHash('sha256').update(b);

const tokenFor = (/** @type {string} */ to) => {
  const m = [...sent].reverse().find(x => x.to === to && /\/share#t=/.test(x.text));
  return m ? (/\/share#t=([A-Za-z0-9_-]{43})/.exec(m.text)?.[1] ?? null) : null;
};
const codeFor = (/** @type {string} */ to) => {
  const m = [...sent].reverse().find(x => x.to === to && /\b\d{8}\b/.test(x.text) && !/\/share#t=/.test(x.text));
  return m ? (/\b(\d{8})\b/.exec(m.text)?.[1] ?? null) : null;
};

test('device binding of app guest sessions', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const clock = S.testServices().account.clock;
  const NAME = `shp_owner_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const ownerId = (
    await db.get('INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id', [NAME, await ownerHash()])
  ).id;
  await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10001-1')`, [ownerId]);
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    S.environment({ REQUEST_PROOF_REQUIRED_FROM: undefined });
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);

  const ownerSrv = testServer(_req, { session: { userId: ownerId }, t });
  const guestSrv = testServer(_req, { t });
  /** @param {string} base @param {string} method @param {string} url @param {object} [body] @param {Record<string, string>} [headers] */
  const call = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await r.text();
    const json = text ? JSON.parse(text) : null;
    return { status: r.status, code: json?.code, body: json };
  };
  /** @param {string} method @param {string} url @param {object} [body] @param {Record<string, string>} [headers] */
  const asGuest = (method, url, body, headers) => call(guestSrv.base, method, url, body, headers);

  /** A key pair as the app's Keystore makes it: EC P-256, the public half as SPKI DER in Base64. */
  const deviceKey = () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    return { privateKey, spki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
  };
  /** Version 2 as the app signs it (core-network RequestProof), with [origin] version 3: no body, no Content-Type on
   * a GET. @param {import('node:crypto').KeyObject} key @param {string} token @param {string} target
   * @param {string} [nonce] @param {string} [origin] */
  const proof = (key, token, target, nonce = randomBytes(18).toString('base64url'), origin) => {
    const v = origin ? 3 : 2;
    const ts = Math.floor(clock.now() / 1000);
    const body = sha256(Buffer.alloc(0)).digest('base64url');
    const digest = sha256(token).digest('hex');
    const lines = [
      `BrickInventory-Request/${v}`,
      'GET',
      target,
      ts,
      nonce,
      body,
      digest,
      '',
      ...(origin ? [origin] : []),
    ];
    const sig = sign('sha256', Buffer.from(lines.join('\n'), 'utf8'), { key, dsaEncoding: 'der' });
    return `v=${v};ts=${ts};nonce=${nonce};body=${body};sig=${sig.toString('base64')}`;
  };

  /** A share of the owner, confirmed by the app with `requestKey` (or without, as an older app). */
  /** @param {string} email @param {string} [requestKey] */
  const confirmed = async (email, requestKey) => {
    await freshInviteLimit(db);
    const created = await call(ownerSrv.base, 'POST', '/api/v2/shares', {
      email,
      invitee_name: 'Oma',
      views: ['sets'],
      password: OWNER_PASSWORD,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const token = tokenFor(email);
    assert.equal((await asGuest('POST', '/api/v2/share/open', { token })).status, 200);
    const r = await asGuest('POST', '/api/v2/share/confirm', {
      token,
      code: codeFor(email),
      client: 'app',
      ...(requestKey ? { request_key: requestKey } : {}),
    });
    return { id: created.body.share.id, token, r, guest: r.body?.guest_token };
  };

  const key = deviceKey();
  const bound = await confirmed(`bound_${P}@example.org`, key.spki);
  const legacy = await confirmed(`legacy_${P}@example.org`);

  await t.test('a bound session needs its device signature on every request, once per nonce', async () => {
    assert.equal(bound.r.status, 200, JSON.stringify(bound.r.body));
    const SETS = '/api/v2/share/sets';
    const auth = { authorization: `Share ${bound.guest}` };
    const bare = await asGuest('GET', SETS, undefined, auth);
    assert.deepEqual([bare.status, bare.code], [401, 'request_proof_required'], 'a copied token alone opens nothing');
    const nonce = randomBytes(18).toString('base64url');
    const ok = await asGuest('GET', SETS, undefined, {
      ...auth,
      'x-request-proof': proof(key.privateKey, bound.guest, SETS, nonce),
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(
      ok.body.sets.map((/** @type {{ set_number: string }} */ s) => s.set_number),
      ['10001-1'],
    );
    const replay = await asGuest('GET', SETS, undefined, {
      ...auth,
      'x-request-proof': proof(key.privateKey, bound.guest, SETS, nonce),
    });
    assert.deepEqual([replay.status, replay.code], [401, 'request_proof_invalid'], 'a replayed nonce');
    const other = deviceKey();
    const foreign = await asGuest('GET', SETS, undefined, {
      ...auth,
      'x-request-proof': proof(other.privateKey, bound.guest, SETS),
    });
    assert.deepEqual([foreign.status, foreign.code], [401, 'request_proof_invalid'], 'another device signs');
    const elsewhere = await asGuest('GET', SETS, undefined, {
      ...auth,
      'x-request-proof': proof(key.privateKey, bound.guest, '/api/v2/share/info'),
    });
    assert.deepEqual([elsewhere.status, elsewhere.code], [401, 'request_proof_invalid'], 'a proof for another path');
  });

  await t.test('a proof made for this server holds, one made for another address does not', async () => {
    const INFO = '/api/v2/share/info';
    /** @param {string} [origin] */
    const info = origin =>
      asGuest('GET', INFO, undefined, {
        authorization: `Share ${bound.guest}`,
        'x-request-proof': proof(key.privateKey, bound.guest, INFO, undefined, origin),
      });
    const announced = (await info()).body.share.request_proof_origin;
    assert.equal(announced, 'http://localhost');
    assert.equal((await info(announced)).status, 200);
    const relayed = await info('https://other.example');
    assert.deepEqual([relayed.status, relayed.code], [401, 'request_proof_invalid']);
  });

  await t.test('a key is only an app key, and only a P-256 public key', async () => {
    const email = `junk_${P}@example.org`;
    await freshInviteLimit(db);
    await call(ownerSrv.base, 'POST', '/api/v2/shares', {
      email,
      invitee_name: 'Oma',
      views: ['sets'],
      password: OWNER_PASSWORD,
    });
    const token = tokenFor(email);
    await asGuest('POST', '/api/v2/share/open', { token });
    const code = codeFor(email);
    const asWeb = await asGuest('POST', '/api/v2/share/confirm', { token, code, client: 'web', request_key: key.spki });
    assert.deepEqual([asWeb.status, asWeb.code], [400, 'value_invalid'], 'the web cannot sign');
    const junk = await asGuest('POST', '/api/v2/share/confirm', {
      token,
      code,
      client: 'app',
      request_key: Buffer.from('kein Schlüssel, nur Text der lang genug ist für das Muster der Spalte').toString(
        'base64',
      ),
    });
    assert.deepEqual([junk.status, junk.code], [400, 'value_invalid'], 'no public key');
  });

  await t.test('the owner sees the sessions without a device key', async () => {
    const list = await call(ownerSrv.base, 'GET', '/api/v2/shares');
    const byId = (/** @type {number} */ id) => list.body.shares.find((/** @type {{ id: number }} */ s) => s.id === id);
    assert.deepEqual([byId(bound.id).devices, byId(bound.id).unbound_devices], [1, 0]);
    assert.deepEqual([byId(legacy.id).devices, byId(legacy.id).unbound_devices], [1, 1]);
  });

  await t.test('an unbound app session ends after seven idle days, a bound one does not', async () => {
    const auth = { authorization: `Share ${legacy.guest}` };
    assert.equal((await asGuest('GET', '/api/v2/share/info', undefined, auth)).status, 200, 'older apps keep working');
    const age = (/** @type {string} */ hash) =>
      db.run(`UPDATE share_sessions SET last_used_at = now() - interval '8 days' WHERE session_hash = $1`, [hash]);
    await age(sha256(legacy.guest).digest('hex'));
    await age(sha256(bound.guest).digest('hex'));
    const ended = await asGuest('GET', '/api/v2/share/info', undefined, auth);
    assert.deepEqual([ended.status, ended.code], [401, 'share_session_invalid']);
    const INFO = '/api/v2/share/info';
    const kept = await asGuest('GET', INFO, undefined, {
      authorization: `Share ${bound.guest}`,
      'x-request-proof': proof(key.privateKey, bound.guest, INFO),
    });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
  });

  await t.test(
    "from the operator's day an unbound app session and a confirmation without a key are refused",
    async () => {
      const late = await confirmed(`late_${P}@example.org`);
      assert.equal(late.r.status, 200);
      S.environment({ REQUEST_PROOF_REQUIRED_FROM: new Date(clock.now() - DAY_MS).toISOString().slice(0, 10) });
      const r = await asGuest('GET', '/api/v2/share/info', undefined, { authorization: `Share ${late.guest}` });
      assert.deepEqual([r.status, r.code], [401, 'request_proof_required']);
      const again = await confirmed(`again_${P}@example.org`);
      assert.deepEqual([again.r.status, again.r.code], [401, 'request_proof_required']);
      const fresh = deviceKey();
      const withKey = await confirmed(`withkey_${P}@example.org`, fresh.spki);
      assert.equal(withKey.r.status, 200, 'a new app binds and goes on');
      S.environment({ REQUEST_PROOF_REQUIRED_FROM: undefined });
    },
  );
});
