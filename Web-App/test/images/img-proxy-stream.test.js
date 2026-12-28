/**
 * The image proxy's streamed path against a local CDN (helpers/https-stub.js): what the client and the
 * disk cache get when the CDN answers in parallel, cut off, compressed or slowly.
 *
 * Counter-checks (22.11.2026, each alone):
 *   A  tmpFile without randomUUID() → red “a concurrent cut-off request …” (the cut one deletes the shared tmp)
 *   B  intoCache() deferred by setTimeout(…, 30) → red “the cache gets every byte …” (not cached)
 *   C  unpacked() without the gzip branch → red “a gzip body …” (client gets gzip)
 *   D  res.removeHeader('Content-Length') removed → red the same test (length of the compressed body)
 *   E  the second header set without 'Accept-Encoding': 'identity' → red “both attempts ask uncompressed”
 *   F  raw.destroy() removed from res.on('close') → red “an aborted client request releases …”
 *   G  the streamed path with `public, max-age=86400` → red “streamed briefly, cached with ETag”
 *   K  (17.12.2026) the cache hit back to `max-age=86400` → red “streamed briefly, cached with ETag” (a week)
 *   H  the discard on a body error removed (tmp renamed anyway) → red “a cut-off response …”
 *   I  (07.12.2026) the count on the decompressor in unpacked() removed → red “a gzip bomb …” (64 MB to
 *      the client and into the cache)
 *   J  (07.12.2026) raw.on('error', …) in unpacked() removed → red “a cut-off gzip body …” (it hangs)
 *   L  (26.12.2026) body.on('close', …) in intoCache() removed → red “aborted requests leave neither …”
 *      (20 open descriptors and 20 .tmp files)
 *   M  (26.12.2026) body.destroy() removed from res.on('close') → red the same test (the gzip half)
 *   (The size check before the rename stays green when removed: Node reports a short body as an
 *   error, so the discard path catches it first.)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-imgstream-'));
process.env.APP_ROOT = root;
process.env.IMAGE_FETCHES_PER_MINUTE = '1000';
const express = require('express');
const { buildAndRequire, testData, replaceServices, testServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { httpsStub } = require('../helpers/https-stub');
const { portOf } = require('../helpers/server');
const { until } = require('../helpers/time');
replaceServices('images', { setNumberInScope: async () => false });
const passThroughImage = (/** @type {unknown[]} */ ...a) =>
  _req('src/images/http/imageProxy.js').passThroughImage(testServices(), ...a);
const { proxyCacheKey } = _req('src/images/images.js');
const cacheDir = path.join(root, 'data', 'img_proxy_cache');

const app = express();
app.use((req, _res, next) => {
  /** @type {any} */ (req).session = { userId: 800000 + (process.pid % 100000) };
  next();
});
app.get('/p', passThroughImage);
const srv = app.listen(0);
/** @param {string} u */
const proxied = u => `http://127.0.0.1:${portOf(srv)}/p?url=${encodeURIComponent(u)}`;
/** @param {string} name */
const cdn = name => `https://cdn.rebrickable.com/media/parts/${name}-${process.pid}.png`;
/** @param {string} u */
const cached = u => path.join(cacheDir, proxyCacheKey(u));
const IMAGE = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200_000, 9)]);

test.after(async () => {
  srv.close();
  await testData()
    .pool?.end?.()
    .catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
});

test('a concurrent cut-off request does not spoil the complete one', async t => {
  const u = cdn('parallel');
  let n = 0;
  /** @type {(value?: unknown) => void} */
  let firstArrived = () => {};
  const first = new Promise(r => (firstArrived = r));
  await httpsStub(t, (_c, res) => {
    const cut = ++n === 2;
    firstArrived();
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(IMAGE.length) });
    // In pieces, so that both writers overlap; the second CDN response breaks off midway.
    let i = 0;
    const step = () => {
      if (cut && i >= 50_000) return res.socket?.destroy();
      if (i >= IMAGE.length) return res.end();
      res.write(IMAGE.subarray(i, i + 16_384));
      i += 16_384;
      setTimeout(step, cut ? 1 : 10);
    };
    step();
  });
  const get = () =>
    fetch(proxied(u))
      .then(async r => Buffer.from(await r.arrayBuffer()))
      .catch(() => Buffer.alloc(0));
  // The second request starts only once the first reached the CDN: under load a fixed 5 ms let the
  // second one overtake, and the "complete" client got the cut-off response.
  const [whole] = await Promise.all([get(), first.then(get)]);
  assert.ok(whole.equals(IMAGE), `client got ${whole.length} bytes`);
  assert.ok(await until(() => fs.existsSync(cached(u)), 3000), 'the complete image was not cached');
  assert.ok(fs.readFileSync(cached(u)).equals(IMAGE), `cache file has ${fs.statSync(cached(u)).size} bytes`);
});

test('the cache gets every byte, even the first chunk', async t => {
  const u = cdn('first');
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(IMAGE.length) });
    res.end(IMAGE);
  });
  const r = await fetch(proxied(u));
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(IMAGE));
  assert.ok(await until(() => fs.existsSync(cached(u))), 'not cached');
  assert.equal(fs.statSync(cached(u)).size, IMAGE.length);
});

test('a gzip body is unpacked for client and cache', async t => {
  const u = cdn('gzip');
  const gz = zlib.gzipSync(IMAGE);
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, {
      'content-type': 'image/png',
      'content-encoding': 'gzip',
      'content-length': String(gz.length),
    });
    res.end(gz);
  });
  const r = await fetch(proxied(u));
  const body = Buffer.from(await r.arrayBuffer());
  assert.equal(r.headers.get('content-encoding'), null);
  assert.notEqual(r.headers.get('content-length'), String(gz.length));
  assert.ok(body.equals(IMAGE), `client got ${body.length} bytes`);
  assert.ok(await until(() => fs.existsSync(cached(u))));
  assert.ok(fs.readFileSync(cached(u)).equals(IMAGE), 'the cache holds the compressed body');
});

/** Reads a response to its end or abort and counts the bytes, without holding them.
 * @param {string} url
 */
async function countBody(url) {
  let n = 0;
  let ended = 'complete';
  try {
    const r = await fetch(url);
    for await (const c of r.body ?? assert.fail('response without body')) n += c.length;
  } catch {
    ended = 'aborted';
  }
  return { n, ended };
}

test('a gzip bomb ends at the size limit, uncached', async t => {
  const u = cdn('bomb');
  const MB64 = 64 * 1024 * 1024;
  const gz = zlib.gzipSync(Buffer.alloc(MB64, 0), { level: 9 });
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, {
      'content-type': 'image/png',
      'content-encoding': 'gzip',
      'content-length': String(gz.length),
    });
    res.end(gz);
  });
  const { imgProxyFailures } = _req('src/images/imgProxyStats.js');
  const got = await countBody(proxied(u));
  assert.ok(gz.length < 1024 * 1024, `test setup: ${gz.length} bytes compressed`);
  assert.equal(got.ended, 'aborted', `the client got all ${got.n} bytes`);
  assert.ok(got.n <= 21 * 1024 * 1024, `${got.n} bytes reached the client`);
  assert.ok(await until(() => String(imgProxyFailures.lastError).includes(u), 3000), 'not counted');
  const left = () => fs.readdirSync(cacheDir).filter(f => f.startsWith(proxyCacheKey(u)));
  await until(() => left().length === 0, 3000);
  assert.deepEqual(left(), [], 'the bomb is in the cache');
});

test('a cut-off gzip body ends the response', async t => {
  const u = cdn('gzipcut');
  const gz = zlib.gzipSync(IMAGE);
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, {
      'content-type': 'image/png',
      'content-encoding': 'gzip',
      'content-length': String(gz.length),
    });
    res.write(gz.subarray(0, gz.length >> 1), () => setTimeout(() => res.socket?.destroy(), 20));
  });
  const got = await Promise.race([
    countBody(proxied(u)),
    new Promise(r => setTimeout(() => r({ ended: 'hangs' }), 5000)),
  ]);
  assert.equal(got.ended, 'aborted');
  assert.equal(fs.existsSync(cached(u)), false, 'a cut-off image went into the cache');
});

test('both attempts ask uncompressed', async t => {
  const u = cdn('identity');
  const stub = await httpsStub(t, (c, res) => {
    // The hotlink protection: the first attempt (with referer) gets 404.
    if (c.headers.referer) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'image/png' });
    res.end(IMAGE);
  });
  const r = await fetch(proxied(u));
  await r.arrayBuffer();
  assert.equal(r.status, 200);
  assert.deepEqual(
    stub.calls.map(c => [!!c.headers.referer, c.headers['accept-encoding']]),
    [
      [true, 'identity'],
      [false, 'identity'],
    ],
  );
});

test('an aborted client request releases the CDN connection', async t => {
  const u = cdn('abort');
  let closed = false;
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(IMAGE.length) });
    res.write(IMAGE.subarray(0, 1000));
    res.on('close', () => {
      closed = true;
    });
    // The rest never comes: only the proxy can end this connection.
  });
  const ac = new AbortController();
  const r = await fetch(proxied(u), { signal: ac.signal });
  const reader = (r.body ?? assert.fail('response without body')).getReader();
  await reader.read();
  ac.abort();
  assert.ok(await until(() => closed, 3000), 'the CDN connection stays open');
  assert.equal(fs.existsSync(cached(u)), false, 'a cut-off image went into the cache');
});

test('aborted requests leave neither an open file nor a temporary one', async t => {
  const { imgProxyFailures } = _req('src/images/imgProxyStats.js');
  const failures = imgProxyFailures.other;
  const gz = zlib.gzipSync(Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * i) % 251)));
  await httpsStub(t, (c, res) => {
    const packed = String(c.path).includes('gz');
    const body = packed ? gz : IMAGE;
    res.writeHead(200, {
      'content-type': 'image/png',
      ...(packed ? { 'content-encoding': 'gzip' } : {}),
      'content-length': String(body.length),
    });
    // The rest never comes: the clients leave in the middle of the image.
    res.write(body.subarray(0, body.length >> 1));
  });
  const urls = Array.from({ length: 20 }, (_, i) => cdn(`leak${i % 2 ? 'gz' : ''}${i}`));
  const keys = urls.map(u => proxyCacheKey(u));
  const files = () => fs.readdirSync(cacheDir).filter(f => keys.some(k => f.startsWith(k)));
  /** This process's open files in the cache folder (Linux). */
  const open = () =>
    !fs.existsSync('/proc/self/fd')
      ? []
      : fs.readdirSync('/proc/self/fd').filter(fd => {
          try {
            return fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith(fs.realpathSync(cacheDir));
          } catch {
            return false;
          }
        });
  let seen = 0;
  for (const u of urls) {
    const ac = new AbortController();
    const r = await fetch(proxied(u), { signal: ac.signal });
    await (r.body ?? assert.fail('response without body')).getReader().read();
    seen = Math.max(seen, files().length);
    ac.abort();
  }
  assert.ok(seen > 0, 'test setup: no temporary file was ever open');
  await until(() => files().length === 0 && open().length === 0, 3000);
  assert.deepEqual(files(), [], 'temporary files stay');
  assert.deepEqual(open(), [], 'descriptors stay open');
  assert.equal(imgProxyFailures.other, failures, 'a client that leaves counts as a failure of the CDN');
});

test('a cut-off response is neither cached nor kept', async t => {
  const u = cdn('cut');
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(IMAGE.length) });
    res.write(IMAGE.subarray(0, 5000), () => setTimeout(() => res.socket?.destroy(), 20));
  });
  await fetch(proxied(u))
    .then(r => r.arrayBuffer())
    .catch(() => {});
  const { imgProxyFailures } = _req('src/images/imgProxyStats.js');
  assert.ok(await until(() => String(imgProxyFailures.lastError).includes(u), 3000), 'the cut was not noticed');
  const left = () => fs.readdirSync(cacheDir).filter(f => f.startsWith(proxyCacheKey(u)));
  // The temp file is removed asynchronously after the discard.
  await until(() => left().length === 0, 3000);
  assert.deepEqual(left(), []);
});

// Counter-check (seen red): `pool: true` removed from the proxy's openImage call → red here.
test('the proxy fetch takes the shared connection pool', async t => {
  const images = testServices().images;
  /** @type {({ pool?: boolean } | undefined)[]} */
  const options = [];
  const open = images.openImage;
  t.mock.method(images, 'openImage', (/** @type {string} */ url, /** @type {{ pool?: boolean } | undefined} */ o) => {
    options.push(o);
    return open.call(images, url, o);
  });
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, { 'content-type': 'image/png' });
    res.end(IMAGE);
  });
  await (await fetch(proxied(cdn('pool')))).arrayBuffer();
  assert.ok(options.length > 0, 'the proxy did not fetch');
  assert.ok(
    options.every(o => o?.pool === true),
    JSON.stringify(options),
  );
});

test('streamed briefly, cached with ETag', async t => {
  const u = cdn('etag');
  await httpsStub(t, (_c, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(IMAGE.length) });
    res.end(IMAGE);
  });
  const first = await fetch(proxied(u));
  await first.arrayBuffer();
  assert.equal(first.headers.get('cache-control'), 'private, max-age=3600, must-revalidate');
  assert.ok(await until(() => fs.existsSync(cached(u))));
  const second = await fetch(proxied(u));
  await second.arrayBuffer();
  assert.equal(second.headers.get('cache-control'), 'private, max-age=604800, must-revalidate');
  const etag = second.headers.get('etag');
  assert.match(etag ?? '', /^"c-\d+-\d+"$/);
});
