/**
 * Static files go out as the build compressed them (scripts/precompress.js, src/http/precompressed.ts):
 * the right encoding for Accept-Encoding, with the original Content-Type, Vary and an ETag, and never a
 * compressed file older than its source. The stack is the app's: compression, then the precompressed
 * files, then express.static.
 *
 * Counter-checks (17.12.2026, each alone):
 *   A  precompressed() not mounted → red “brotli from the file …” (the body is the middleware's, no ETag
 *      of the .br, Content-Length missing)
 *   B  freshBeside() without the mtime comparison → red “a compressed file older than its source …”
 *   C  res.type(path.extname(file)) removed → red “brotli from the file …” (application/octet-stream)
 *   D  path.normalize() and the startsWith(base) check removed together → red “nothing outside public/ …”
 *      (the secret goes out; each guard alone holds)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const http = require('node:http');
const express = require('express');
const compression = require('compression');

const _req = require('../helpers/sources').buildAndRequire();
const { precompressed } = _req('src/http/precompressed.js');
const { portOf } = require('../helpers/server');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-precompressed-'));
const pub = path.join(root, 'public');
fs.mkdirSync(path.join(pub, 'js'), { recursive: true });
const SOURCE = Buffer.from(`console.log(${JSON.stringify('x'.repeat(4000))});\n`);
fs.writeFileSync(path.join(pub, 'js', 'app.js'), SOURCE);
const BR = zlib.brotliCompressSync(SOURCE);
fs.writeFileSync(path.join(pub, 'js', 'app.js.br'), BR);
fs.writeFileSync(path.join(pub, 'js', 'app.js.gz'), zlib.gzipSync(SOURCE));
fs.writeFileSync(path.join(root, 'secret.js'), 'x'.repeat(2000));
fs.writeFileSync(path.join(root, 'secret.js.br'), zlib.brotliCompressSync(Buffer.from('x'.repeat(2000))));

const app = express();
app.use(compression({ threshold: 1024 }));
app.use(precompressed(pub, '7d'));
app.use(express.static(pub, { index: false, maxAge: '7d' }));
const srv = app.listen(0);
test.after(() => {
  srv.close();
  fs.rmSync(root, { recursive: true, force: true });
});

/** Raw bytes and headers, without fetch's automatic decompression.
 * @param {string} p @param {string} encoding
 * @returns {Promise<{ status: number | undefined, headers: http.IncomingHttpHeaders, body: Buffer }>} */
const get = (p, encoding) =>
  new Promise((resolve, reject) => {
    http
      .get({ port: portOf(srv), path: p, headers: { 'accept-encoding': encoding } }, res => {
        /** @type {Buffer[]} */
        const parts = [];
        res.on('data', c => parts.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
      })
      .on('error', reject);
  });

test('brotli from the file, with type, Vary, length and ETag', async () => {
  const r = await get('/js/app.js', 'gzip, deflate, br');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-encoding'], 'br');
  assert.match(r.headers['content-type'] ?? '', /^(application|text)\/javascript/);
  assert.match(r.headers.vary ?? '', /Accept-Encoding/i);
  assert.equal(Number(r.headers['content-length']), BR.length);
  assert.ok(r.headers.etag, 'no ETag');
  assert.match(r.headers['cache-control'] ?? '', /max-age=604800/);
  assert.ok(r.body.equals(BR), 'the body is not the prebuilt .br');
  const again = await new Promise((resolve, reject) =>
    http
      .get(
        {
          port: portOf(srv),
          path: '/js/app.js',
          headers: { 'accept-encoding': 'br', 'if-none-match': String(r.headers.etag) },
        },
        res => {
          res.resume();
          resolve(res.statusCode);
        },
      )
      .on('error', reject),
  );
  assert.equal(again, 304);
});

test('gzip when the client takes no brotli, the file itself when it takes neither', async () => {
  const gz = await get('/js/app.js', 'gzip');
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.ok(zlib.gunzipSync(gz.body).equals(SOURCE));
  const plain = await get('/js/app.js', 'identity');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.ok(plain.body.equals(SOURCE));
});

test('a compressed file older than its source is not sent', async () => {
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(pub, 'js', 'app.js'), later, later);
  try {
    const r = await get('/js/app.js', 'br');
    assert.ok(!r.body.equals(BR), 'the stale .br went out');
    assert.ok(zlib.brotliDecompressSync(r.body).equals(SOURCE));
  } finally {
    const now = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(pub, 'js', 'app.js'), now, now);
  }
});

test('nothing outside public/ goes out', async () => {
  const r = await get('/../secret.js', 'br');
  assert.notEqual(r.status, 200);
  const encoded = await get('/%2e%2e/secret.js', 'br');
  assert.notEqual(encoded.status, 200);
});
