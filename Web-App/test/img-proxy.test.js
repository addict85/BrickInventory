/**
 * Image proxy: delivery, caching, diagnosis.
 *
 * Counter-checks for the cases moved to image-proxy-deckel.test.js (type check, placeholder)
 * and img-cache-serve.test.js (304) stand there; for 304 each
 * the `req.fresh` line removed in src/images/http/imageCacheDelivery.ts → red there
 * “known state → 304 and NO image” (08.11.2026). Double slashes
 * in the path → sicherheit-querschnitt-db I (normalization removed → red there).
 * Counters and log of the failures, content check of the probe →
 * image-proxy-deckel.test.js I and J. The streamed path (temp files, completeness, unpacking,
 * abort, Cache-Control): img-proxy-stream.test.js; the probes over the server: admin-probes-db.test.js;
 * minifigure images of the holding: image-follow-up-preview-db.test.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// The image proxy moved from server.ts to routes/imgProxy.ts (server.ts
// had become a small monolith again with over 1200 lines of proxy, thumb queue,
// cluster setup and startup orchestration). The facts checked here
// apply unchanged — they are just spread over two files now:
const SERVER_ONLY = require('./helpers/sources').startSource();
const PROXY = require('./helpers/sources').proxyThumbSource();
const SERVER = SERVER_ONLY + '\n' + PROXY;

test('the connection pool is wide enough', async () => {
  // With 8 a single opened image waited behind 60 tile requests
  // 1195 ms; with 32 it is 282 ms, without limit 153 ms.
  // The pool stands in the client (clients/imageCdn.ts), the proxy takes it with `pool: true`.
  // Counter-check (05.11.2026): maxSockets 8 in clients/imageCdn.ts → red.
  const { openImage } = require('./helpers/sources').buildAndRequire()('clients/imageCdn.js');
  const { recording } = require('./helpers/https-recording');
  const url = 'https://cdn.rebrickable.com/media/sets/1-1.jpg';
  const [withPool, withoutPool] = await recording(async () => {
    await openImage(url, { maxBytes: 1000, pool: true }).catch(() => {});
    await openImage(url, { maxBytes: 1000 }).catch(() => {});
  });
  const agent = withPool?.options.agent;
  assert.ok(agent, 'the proxy fetch does not take the pool');
  assert.ok(agent.maxSockets >= 32, `maxSockets ${agent.maxSockets} is too tight — single fetches wait noticeably`);
  assert.equal(agent.keepAlive, true, 'Reuse saves the TLS handshake');
  assert.equal(withoutPool?.options.agent, undefined, 'a single fetch keeps no connection open');
  assert.match(SERVER, /pool: true/, 'the proxy does not take the pool');
});

// Counter-checks (01.12.2026, each alone): the step 'Bild-Cache' deleted from cleanupDaily →
// red “the image cache belongs to the daily cleanup”; a setInterval(…) added to
// registerImgProxy → red “no own interval in the web process”.
test('the cache cleanup run is a scheduled job', t => {
  require('./helpers/sources').buildAndRequire(); // builds dist/
  // Straight from dist/: the loader would bind this file's real context as the first argument.
  const load = rel => require(path.join(ROOT, 'dist', rel));
  const calls = [];
  const k = {
    finances: { deleteOldPrices: async () => 0 },
    account: { onCleanupSteps: () => [] },
    images: {
      imageLimits: () => ({ cacheMaxBytes: 1234 }),
      cleanImageCacheOn: async (max, now) => calls.push([max, now]),
    },
    clock: { now: () => 42 },
    db: { query: async () => ({ rows: [] }) },
  };
  return load('src/management/cleanup.js')
    .cleanupDaily(k)
    .catch(() => {}) // the backup step finds no database here; the steps run independently
    .then(() => {
      assert.deepEqual(calls, [[1234, 42]], 'the image cache belongs to the daily cleanup');
      const { registerImgProxy } = load('routes/imgProxy.js');
      const timer = t.mock.method(global, 'setInterval');
      registerImgProxy({ get() {} }, { account: {}, images: {} });
      timer.mock.restore();
      assert.equal(timer.mock.callCount(), 0, 'no own interval in the web process');
    });
});
