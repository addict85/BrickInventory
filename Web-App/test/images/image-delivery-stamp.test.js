/**
 * Image addresses carry their content stamp (`?v=`, the preview's mtime): a list hands it out with the
 * preview, the WebP variants carry the same, and the delivery answers a matching stamp as immutable for a
 * year. Without a stamp, with a stale one, on the original and on a redirect it stays `max-age=0`.
 *
 * Counter-checks (intended, each alone):
 *   A  stampMatches() always false → red: “a current stamp is kept for a year” (max-age=0)
 *   B  stampMatches() without the comparison (any `v` counts) → red: “a stale stamp revalidates”
 *   C  the WebP source mapping removed from stampMatches() → red: “the variants carry the preview's
 *      stamp” (the variant's own mtime differs)
 *   D  the immutable header set before the missing-variant redirect → red: “a redirect is not kept”
 *   E  resolveImageLocal() without `?v=` → red: “the list hands out the stamp”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-image-stamp-'));
process.env.APP_ROOT = root;
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);

test('stamped image addresses are kept, all others revalidate', async t => {
  const express = require('express');
  const { deliverImage } = _req('src/images/http/imageDelivery.js');
  const images = _req('src/images/images.js');
  const sets = path.join(root, 'data', 'images', 'sets');
  fs.mkdirSync(sets, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const f of ['9-1.jpg', '9-1_thumb.jpg', '9-1_thumb.webp']) fs.writeFileSync(path.join(sets, f), JPEG);
  fs.writeFileSync(path.join(sets, '8-1.jpg'), JPEG);
  fs.writeFileSync(path.join(sets, '8-1_thumb.jpg'), JPEG);
  // The variant written a few seconds after its JPEG preview: its own mtime is no stamp.
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(sets, '9-1_thumb.webp'), later, later);

  const app = express();
  app.get('/images/*path', (req, res) => {
    Object.assign(req, { session: { userId: 1 } });
    return deliverImage(
      { account: {}, images: { cdnForMissingImage: async () => /** @type {string | null} */ (null) } },
      req,
      res,
    );
  });
  const server = app.listen(0);
  t.after(() => server.close());
  const get = async (/** @type {string} */ p) => {
    const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual' });
    await r.arrayBuffer();
    return { status: r.status, cache: r.headers.get('cache-control') };
  };

  await images.preloadImageLocals(['/images/sets/9-1.jpg', '/images/sets/8-1.jpg']);
  const listed = images.resolveImageLocal('/images/sets/9-1.jpg');
  const stamp = /\?v=([0-9a-z]+)$/.exec(listed)?.[1];

  await t.test('the list hands out the stamp', () => {
    assert.ok(stamp, `the list hands out the stamp: ${listed}`);
    assert.match(listed, /^\/images\/sets\/9-1_thumb\.jpg\?v=/);
  });

  await t.test('a current stamp is kept for a year', async () => {
    const r = await get(`/images/sets/9-1_thumb.jpg?v=${stamp}`);
    assert.equal(r.status, 200);
    assert.equal(r.cache, 'private, max-age=31536000, immutable', 'a current stamp is kept for a year');
  });

  await t.test("the variants carry the preview's stamp", async () => {
    const r = await get(`/images/sets/9-1_thumb.webp?v=${stamp}`);
    assert.equal(r.status, 200);
    assert.equal(r.cache, 'private, max-age=31536000, immutable', "the variants carry the preview's stamp");
  });

  await t.test('a stale stamp revalidates', async () => {
    for (const p of [
      '/images/sets/9-1_thumb.jpg?v=0',
      '/images/sets/9-1_thumb.jpg',
      `/images/sets/9-1.jpg?v=${stamp}x`,
    ])
      assert.equal((await get(p)).cache, 'private, max-age=0', `a stale stamp revalidates: ${p}`);
  });

  await t.test('a redirect is not kept', async () => {
    const own = /\?v=([0-9a-z]+)$/.exec(images.resolveImageLocal('/images/sets/8-1.jpg'))?.[1];
    assert.ok(own);
    // No WebP variant yet: the browser is sent to the JPEG preview.
    const r = await get(`/images/sets/8-1_thumb.webp?v=${own}`);
    assert.equal(r.status, 302);
    assert.equal(r.cache, 'private, max-age=0', 'a redirect is not kept');
  });
});
