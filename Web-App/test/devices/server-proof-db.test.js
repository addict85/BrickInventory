/**
 * The server proves itself to a signed-in app (POST /auth/server-proof, src/account/deviceAuth/serverProof.ts):
 * HMAC under the token hash over the app's nonce, the server's own address and the key of its own certificate.
 * The app runs the same corpus (shared/server-proof.json) in ServerProofTest.
 *
 * Counter-checks (measured 25.12.2026, patches in test-counterchecks/):
 *   A  the label of the proof changed in 0282 → red: “every case of the shared corpus …”
 *   B  provenLeaf() asking the public name instead of config.tlsProofAddress → red: “the proof names the certificate
 *      inside, not the one the public name leads to” (it vouches for the other machine's key)
 *   C  0282 without the expiry conditions → red: “no proof fits an access that ended”
 *   D  an unknown id refused instead of answered under the decoy → red: “an unknown id is answered like a known one”
 *   E  the decoy drawn anew for every question → red: “an unknown id is answered like a known one” (the same question, two answers)
 *   F  0282 without u.is_active → red: “no proof fits an access that ended” (locked account)
 *   G  ipThrottle removed at the route → red: “one address cannot ask without end”
 *   H  (02.01.2027) provenLeaf() counting a guessed address as a named one → red: “a guessed address proves only what
 *      the public name does not contradict”
 *   I  (02.01.2027) shownLeaf() asking only the public name → red: “the QR code carries the key where the router does
 *      not lead the name back inside”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, openssl.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { execFileSync } = require('node:child_process');
const { createHash, createHmac, randomBytes, X509Certificate } = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, testServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer, portOf } = require('../helpers/server');
const { setConfig } = _req('src/infra/config.js');
const db = testData();

const CORPUS = path.join(__dirname, '..', '..', '..', 'shared', 'server-proof.json');
/** @type {{ token: string, id: string, nonce: string, host: string, port: number, spki: string, proof: string }[]} */
const cases = JSON.parse(fs.readFileSync(CORPUS, 'utf8')).cases;

const NAME = 'server_proof';
const sha = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex');
const idOf = (/** @type {string} */ token) => sha(`brickinventory-server-proof-id:v1:${sha(token)}`);
const newNonce = () => randomBytes(32).toString('base64url');
/** What the app computes from its token. @param {string} token @param {string} nonce @param {number} port @param {string} spki */
const expected = (token, nonce, port, spki) =>
  createHmac('sha256', Buffer.from(sha(token), 'hex'))
    .update(['brickinventory-server-proof:v1', nonce, 'localhost', port, spki].join('\n'))
    .digest('base64');

/** A root and two certificates for “localhost” from it: the server's own and that of a machine in between. */
function certificates(/** @type {string} */ dir) {
  const run = (/** @type {string[]} */ ...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes'];
  run('req', '-x509', ...key, '-keyout', 'root.key', '-out', 'root.crt', '-days', '2', '-subj', '/CN=proof-root');
  fs.writeFileSync(path.join(dir, 'san'), 'subjectAltName=DNS:localhost\n');
  return ['own', 'other'].map(n => {
    run('req', ...key, '-keyout', `${n}.key`, '-out', `${n}.csr`, '-subj', `/CN=${n}`);
    const from = ['-CA', 'root.crt', '-CAkey', 'root.key', '-CAcreateserial', '-extfile', 'san'];
    run('x509', '-req', '-in', `${n}.csr`, ...from, '-days', '2', '-out', `${n}.crt`);
    const cert = fs.readFileSync(path.join(dir, `${n}.crt`), 'utf8');
    const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
    return {
      cert,
      key: fs.readFileSync(path.join(dir, `${n}.key`), 'utf8'),
      spki: createHash('sha256').update(spki).digest('base64'),
    };
  });
}

test('every case of the shared corpus', async t => {
  if (!(await dataOrSkip(t, _req))) return;
  assert.ok(cases.length >= 3);
  for (const c of cases) {
    assert.equal(idOf(c.token), c.id);
    // The key goes in as the decoy: the same computation, without a row per case.
    const r = await db.get('SELECT sys_token_server_proof($1, $2, $3, $4, $5, $6) AS proof', [
      sha('nobody'),
      sha(c.token),
      c.nonce,
      c.host,
      c.port,
      c.spki,
    ]);
    assert.equal(r.proof, c.proof, c.host);
  }
});

test('the server proves itself', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-proof-'));
  const [own, other] =
    /** @type {[{ cert: string, key: string, spki: string }, { cert: string, key: string, spki: string }]} */ (
      certificates(dir)
    );
  const listen = async (/** @type {{ cert: string, key: string }} */ c) => {
    const s = tls.createServer({ cert: c.cert, key: c.key }, x => x.end());
    await new Promise(r => s.listen(0, '127.0.0.1', () => r(null)));
    t.after(() => new Promise(r => s.close(r)));
    return portOf(s);
  };
  // The public name leads to the other machine, as with a hijacked DNS entry; its certificate is as valid.
  const publicPort = await listen(other);
  const inside = { host: '127.0.0.1', port: await listen(own) };
  const settings = {
    appBaseUrl: `https://localhost:${publicPort}`,
    caCertificate: path.join(dir, 'root.crt'),
    tlsProofAddress: /** @type {{ host: string, port: number, guessed?: true } | null} */ (inside),
  };
  setConfig(settings);
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
      [NAME],
    )
  ).id;
  t.after(async () => {
    setConfig(null);
    await db.run('DELETE FROM users WHERE username = $1', [NAME]);
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'server-proof%'`);
    fs.rmSync(dir, { recursive: true, force: true });
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { t });
  const token = async (sliding = true) => {
    const plain = randomBytes(32).toString('hex');
    await db.run(
      `INSERT INTO api_tokens (token, user_id, label, sliding, expires_at, hard_expires_at)
                  VALUES ($1, $2, 'Handy', $3, now() + interval '1 day', now() + interval '2 days')`,
      [sha(plain), uid, sliding],
    );
    return plain;
  };
  /** @param {string} id @param {string} nonce @param {object} [more] */
  const ask = async (id, nonce, more = {}) => {
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'server-proof%'`);
    const r = await fetch(`${base}/api/v2/auth/server-proof`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, nonce, ...more }),
    });
    // The running id differs between any two requests.
    const { request_id: _id, ...body } = /** @type {any} */ (await r.json());
    return { status: r.status, body };
  };
  const fits = async (/** @type {string} */ plain) => {
    const nonce = newNonce();
    const r = await ask(idOf(plain), nonce);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.proof === expected(plain, nonce, publicPort, r.body.spki);
  };

  await t.test('the proof names the certificate inside, not the one the public name leads to', async () => {
    const plain = await token();
    const nonce = newNonce();
    const r = await ask(idOf(plain), nonce);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.spki, own.spki);
    assert.equal(r.body.proof, expected(plain, nonce, publicPort, own.spki));
    const again = await ask(idOf(plain), newNonce());
    assert.notEqual(again.body.proof, r.body.proof, 'an old answer fits no other nonce');
  });

  await t.test('address and key are not taken from the request', async () => {
    const id = idOf(await token());
    for (const more of [{ spki: other.spki }, { host: 'boese.example' }, { port: 1 }])
      assert.equal((await ask(id, newNonce(), more)).status, 400, JSON.stringify(more));
    assert.equal((await ask(id, 'kurz')).status, 400);
    assert.equal((await ask(id, `${newNonce().slice(0, 42)}\n`)).status, 400, 'no line of its own in the message');
  });

  await t.test('an unknown id is answered like a known one', async () => {
    const nonce = newNonce();
    const known = await ask(idOf(await token()), nonce);
    const unknown = await ask(sha('nobody'), nonce);
    assert.equal(unknown.status, known.status);
    assert.deepEqual(Object.keys(unknown.body).sort(), Object.keys(known.body).sort());
    assert.equal(unknown.body.spki, known.body.spki);
    assert.match(unknown.body.proof, /^[A-Za-z0-9+/]{43}=$/);
    assert.equal(
      (await ask(sha('nobody'), nonce)).body.proof,
      unknown.body.proof,
      'the same question, the same answer',
    );
    assert.notEqual((await ask(sha('nobody2'), nonce)).body.proof, unknown.body.proof);
  });

  await t.test('no proof fits an access that ended', async () => {
    const plain = await token();
    assert.equal(await fits(plain), true);
    const row = [sha(plain)];
    await db.run(`UPDATE api_tokens SET expires_at = now() - interval '1 second' WHERE token = $1`, row);
    assert.equal(await fits(plain), false, 'expired by disuse');
    await db.run(
      `UPDATE api_tokens SET expires_at = now() + interval '1 day', hard_expires_at = now() - interval '1 second' WHERE token = $1`,
      row,
    );
    assert.equal(await fits(plain), false, 'past its fixed end');
    await db.run(`UPDATE api_tokens SET hard_expires_at = now() + interval '1 day' WHERE token = $1`, row);
    await db.run('UPDATE users SET is_active = false WHERE id = $1', [uid]);
    assert.equal(await fits(plain), false, 'locked account');
    await db.run('UPDATE users SET is_active = true WHERE id = $1', [uid]);
    assert.equal(await fits(plain), true);
    await db.run('DELETE FROM api_tokens WHERE token = $1', row);
    assert.equal(await fits(plain), false, 'revoked');
  });

  await t.test('a swapped token proves in its overlap, and asking changes nothing', async () => {
    const { login } = testServices();
    const before = await token();
    const swapped = await login.rotateToken(before, '127.0.0.1');
    assert.equal(await fits(before), true, 'the app may not have received the new one');
    assert.equal(await fits(swapped.token), true);
    assert.equal(await fits(before), true, 'the question about the successor did not end the overlap');
    // The first real use of the successor does; the consumed token then fits nothing, and nobody is locked out.
    assert.ok((await login.checkToken(swapped.token)).user);
    assert.equal(await fits(before), false);
    assert.equal(await fits(swapped.token), true, 'asking with a consumed token must not end the family');
  });

  await t.test('without its own certificate the server refuses every id alike', async () => {
    const id = idOf(await token());
    const closed = await listen(own);
    const wrong = [
      { ...settings, tlsProofAddress: null },
      { ...settings, tlsProofAddress: { host: '127.0.0.1', port: 1 } },
      // A certificate nobody vouches for says nothing about who answered.
      { ...settings, caCertificate: null, tlsProofAddress: { host: '127.0.0.1', port: closed } },
    ];
    for (const w of wrong) {
      setConfig(w);
      const [known, unknown] = [await ask(id, newNonce()), await ask(sha('nobody'), newNonce())];
      assert.equal(known.status, 503);
      assert.equal(known.body.code, 'server_proof_unavailable');
      assert.deepEqual(unknown, known);
    }
    setConfig(settings);
  });

  await t.test('a guessed address proves only what the public name does not contradict', async () => {
    const plain = await token();
    const guessed = { ...settings, tlsProofAddress: { ...inside, guessed: /** @type {const} */ (true) } };
    // A tunnel or CDN in front, or someone else under the name: the app sees that key, ours would read as an attack.
    setConfig(guessed);
    assert.equal((await ask(idOf(plain), newNonce())).body.code, 'server_proof_unavailable');
    for (const port of [await listen(own), 1]) {
      setConfig({ ...guessed, appBaseUrl: `https://localhost:${port}` });
      const nonce = newNonce();
      const r = await ask(idOf(plain), nonce);
      assert.equal(
        r.status,
        200,
        `${port === 1 ? 'a router without a way back inside' : 'the same key'}: ${r.body.code}`,
      );
      assert.equal(r.body.proof, expected(plain, nonce, port, own.spki));
    }
    setConfig(settings);
  });

  await t.test('the QR code carries the key where the router does not lead the name back inside', async () => {
    const leaf = async (/** @type {object} */ more) => {
      setConfig({ ...settings, ...more });
      return (await testServices().login.createQrAccess(uid, '30')).leaf;
    };
    const unreachable = { appBaseUrl: 'https://localhost:1' };
    const guessed = { tlsProofAddress: { ...inside, guessed: true } };
    assert.equal(await leaf({}), own.spki, 'the named address first');
    assert.equal(await leaf(unreachable), own.spki);
    assert.equal(await leaf({ ...unreachable, ...guessed }), own.spki);
    assert.equal(await leaf(guessed), other.spki, 'a guess gives way to what the app will see');
    assert.equal(await leaf({ tlsProofAddress: null }), other.spki, 'switched off: the name, as before');
    setConfig(settings);
  });

  await t.test('the setup check says when the proof is missing under a public CA', async () => {
    const { profile, settings: values } = testServices();
    await db.run(`DELETE FROM global_settings WHERE key = 'einrichtung_erledigt'`);
    const step = async (/** @type {object} */ more) => {
      setConfig({ ...settings, behindTls: true, caCertificate: null, ...more });
      await values.setGlobalValue('price_cache_ttl', '24'); // forgets the answer of the last five seconds
      const s = (await profile.setupStatus()).steps.find((/** @type {{ id: string }} */ x) => x.id === 'tls_proof');
      return s ? [s.ok, s.required] : null;
    };
    assert.deepEqual(
      await step({}),
      [false, false],
      'no certificate anybody vouches for, and not in the way of a start',
    );
    assert.deepEqual(await step({ tlsNextSpki: [own.spki] }), [true, false], 'the next key is announced');
    assert.equal(await step({ tlsProofAddress: null, tlsProofOff: true }), null, 'the operator said off');
    assert.equal(await step({ caCertificate: settings.caCertificate }), null, 'the app knows the own CA');
    setConfig(settings);
  });

  await t.test('one address cannot ask without end', async () => {
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'server-proof%'`);
    const body = JSON.stringify({ id: sha('nobody'), nonce: newNonce() });
    /** @type {number[]} */
    const seen = [];
    for (let i = 0; i < 121; i++) {
      const r = await fetch(`${base}/api/v2/auth/server-proof`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      await r.arrayBuffer();
      seen.push(r.status);
    }
    assert.deepEqual([...new Set(seen.slice(0, 120))], [200]);
    assert.equal(seen[120], 429);
  });
});
