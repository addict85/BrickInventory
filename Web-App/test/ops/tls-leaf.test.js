/**
 * The server certificate's fingerprint for the QR code (`leaf`): the server asks its own
 * https address and hashes the SPKI of what comes back, like the app does on first contact.
 *
 * Counter-checks (measured 29.11.2026):
 *   A  hashed over the whole certificate (cert.raw) instead of the SPKI → red:
 *      “the fingerprint is the SPKI hash of the certificate the server shows”
 *   B  the https condition removed → red: “only an https address is asked” (an http
 *      address of the same TLS server then returned the fingerprint)
 *   C  the own timer removed (only the socket's error) → red: “a server that never
 *      answers the handshake yields no fingerprint …” (test timeout)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const tls = require('node:tls');

const _req = require('../helpers/sources').buildAndRequire();
const { leafFingerprint } = _req('src/infra/tlsLeaf.js');

const CERT = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'fetch-test.crt'), 'utf8');
const KEY = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'fetch-test.key'), 'utf8');
const EXPECTED = crypto
  .createHash('sha256')
  .update(new crypto.X509Certificate(CERT).publicKey.export({ type: 'spki', format: 'der' }))
  .digest('base64');

/** @param {import('node:net').Server} server
 * @param {import('node:test').TestContext} t
 */
async function listening(server, t) {
  await new Promise(r => server.listen(0, '127.0.0.1', () => r(null)));
  t.after(() => new Promise(r => server.close(r)));
  return /** @type {import('node:net').AddressInfo} */ (server.address()).port;
}

test('the fingerprint is the SPKI hash of the certificate the server shows', async t => {
  const port = await listening(
    tls.createServer({ cert: CERT, key: KEY }, s => s.end()),
    t,
  );
  const fp = await leafFingerprint(`https://127.0.0.1:${port}/`, CERT);
  assert.equal(fp, EXPECTED);
  assert.equal(Buffer.from(fp, 'base64').length, 32);
});

test('a certificate nobody vouches for yields no fingerprint', async t => {
  // Neither a public root nor the internal CA signed it: whoever answers the hairpin is unknown.
  const port = await listening(
    tls.createServer({ cert: CERT, key: KEY }, s => s.end()),
    t,
  );
  assert.equal(await leafFingerprint(`https://127.0.0.1:${port}/`), null);
});

test('only an https address is asked', async t => {
  const port = await listening(
    tls.createServer({ cert: CERT, key: KEY }, s => s.end()),
    t,
  );
  assert.equal(await leafFingerprint(`http://127.0.0.1:${port}`, CERT), null);
  assert.equal(await leafFingerprint(null), null);
  assert.equal(await leafFingerprint('kein url'), null);
});

test('a closed port yields no fingerprint', async () => {
  // A port that was just free: nobody listens there any more.
  const server = net.createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', () => r(null)));
  const free = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  await new Promise(r => server.close(r));
  assert.equal(await leafFingerprint(`https://127.0.0.1:${free}`), null);
});

test('a server that never answers the handshake yields no fingerprint, after the timeout', {
  timeout: 5000,
}, async t => {
  /** @type {import('node:net').Socket[]} */
  const held = [];
  // Before listening(): the hooks run in order, and close() waits for these sockets.
  t.after(() => {
    for (const s of held) s.destroy();
  });
  const port = await listening(
    net.createServer(s => held.push(s)),
    t,
  );
  const start = Date.now();
  assert.equal(await leafFingerprint(`https://127.0.0.1:${port}`, null, { timeoutMs: 300 }), null);
  assert.ok(Date.now() - start < 3000);
});
