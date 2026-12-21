/**
 * /images/… with a preview that cannot be served: written under another UID with mode 0600
 * (EACCES) or empty. Such a preview answered 500 on every request, and the finance table showed
 * the placeholder for many sets. Now the original goes out, then the proxy, then 404 — and the
 * preview is rebuilt so that the next request gets it again.
 * Running as root, the requests run with the effective UID 65534: root reads any file.
 *
 * Counter-checks (seen red 05.12.2026):
 *   A  src/images/http/imageDelivery.ts as on main (previewType() and fallback only on 404) → red:
 *      “unreadable preview: the original goes out” (500), “… without original: via the proxy” (500),
 *      “… and nothing else: 404” (500), “empty preview …” (0 bytes), “unreadable original …” (500)
 *   B  in previewFrom() (src/images/thumbs.ts) again `if (fs.existsSync(thumbFs)) return thumbWeb` →
 *      red: “the unreadable preview is rebuilt”, “empty preview: the original goes out” (not rebuilt)
 *   C  usablePreviewType() accepting an empty file (bytesRead check removed) → red:
 *      “empty preview: the original goes out” (200 with 0 bytes)
 *
 * Counter-checks (seen red 10.12.2026), an empty original left by an aborted download:
 *   D  imageFilePresent() (src/images/imageGuard.ts) back to a plain existence check → red: “empty original:
 *      via the proxy” (200 with 0 bytes, twice), “the image job replaces an empty original” (kept),
 *      “an empty original is not complete” (true)
 *   E  in deliverImage() the check before sendOr() removed → red: “empty original: via the proxy” (the
 *      original itself, 200 with 0 bytes)
 *   F  (20.12.2026, as root) the service's identity released right after the first request → red in the
 *      loaded full run: “the unreadable preview is rebuilt” (the background rebuild ran as root, read the
 *      0600 file and kept it)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-unusable-preview-'));
process.env.APP_ROOT = root;
const { buildAndRequire, testSources } = require('../helpers/sources');
const _req = buildAndRequire();

const SERVICE = 65534;
const asRoot = process.getuid?.() === 0;
let serviceDepth = 0;
/** The file system as the service sees it: as root only with a foreign effective UID. Nested calls keep it,
 * so a block can hold it across a request and the rebuild that request starts in the background.
 * @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
async function asService(fn) {
  if (!asRoot) return fn();
  if (serviceDepth++ === 0) {
    process.setegid(SERVICE);
    process.seteuid(SERVICE);
  }
  try {
    return await fn();
  } finally {
    if (--serviceDepth === 0) {
      process.seteuid(0);
      process.setegid(0);
    }
  }
}

test('a preview that cannot be served falls back instead of 500', async t => {
  const express = require('express');
  const sharp = require('sharp');
  const { deliverImage } = _req('src/images/http/imageDelivery.js');
  const sets = path.join(root, 'data', 'images', 'sets');
  fs.mkdirSync(sets, { recursive: true });
  fs.chmodSync(root, 0o755);
  for (const d of [path.join(root, 'data'), path.join(root, 'data', 'images'), sets])
    if (asRoot) fs.chownSync(d, SERVICE, SERVICE);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const ORIGINAL = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#c33' } })
    .jpeg()
    .toBuffer();
  const PREVIEW = await sharp(ORIGINAL).resize(200).jpeg().toBuffer();
  /** A file of the service, or one it cannot read (root's with 0600, or its own with 000). */
  const put = (/** @type {string} */ name, /** @type {Buffer | string} */ content, readable = true) => {
    const f = path.join(sets, name);
    fs.writeFileSync(f, content);
    if (readable) {
      if (asRoot) fs.chownSync(f, SERVICE, SERVICE);
      fs.chmodSync(f, 0o644);
    } else fs.chmodSync(f, asRoot ? 0o600 : 0o000);
  };
  put('1-1.jpg', ORIGINAL);
  put('1-1_thumb.jpg', PREVIEW, false);
  put('2-1_thumb.jpg', PREVIEW, false);
  put('3-1_thumb.jpg', PREVIEW, false);
  put('4-1.jpg', ORIGINAL);
  put('4-1_thumb.jpg', '');
  put('5-1.jpg', ORIGINAL);
  put('5-1_thumb.jpg', PREVIEW);
  put('6-1.jpg', ORIGINAL, false);
  put('7-1.jpg', '');
  put('8-1.jpg', '');
  put('8-1_thumb.jpg', PREVIEW);
  const cdn = {
    '/images/sets/7-1.jpg': 'https://cdn.rebrickable.com/media/sets/7-1.jpg',
    '/images/sets/7-1_thumb.jpg': 'https://cdn.rebrickable.com/media/sets/7-1.jpg',
    '/images/sets/2-1_thumb.jpg': 'https://cdn.rebrickable.com/media/sets/2-1.jpg',
    '/images/sets/6-1.jpg': 'https://cdn.rebrickable.com/media/sets/6-1.jpg',
  };
  const d = {
    account: {},
    images: {
      cdnForMissingImage: async (/** @type {string} */ p) => /** @type {Record<string, string>} */ (cdn)[p] ?? null,
    },
  };

  const app = express();
  app.get('/images/*path', (req, res) => {
    Object.assign(req, { session: { userId: 1 } });
    return deliverImage(d, req, res);
  });
  const server = app.listen(0);
  t.after(() => server.close());
  const get = (/** @type {string} */ p) =>
    asService(async () => {
      const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
      const r = await fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual' });
      return { status: r.status, location: r.headers.get('location'), body: Buffer.from(await r.arrayBuffer()) };
    });

  // The request starts the rebuild after its response; run as root, that rebuild would read the 0600 file
  // and keep it. The service's identity therefore holds until the rebuilt preview has been seen.
  /** @type {(value?: unknown) => void} */
  let released = () => {};
  const held = asService(() => new Promise(r => (released = r)));
  await t.test('unreadable preview: the original goes out', async () => {
    const r = await get('/images/sets/1-1_thumb.jpg');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, ORIGINAL);
  });

  await t.test('the unreadable preview is rebuilt', async t2 => {
    t2.after(async () => {
      released();
      await held;
    });
    let meta = null;
    for (let i = 0; i < 100 && !meta; i++) {
      meta = await asService(() =>
        sharp(fs.readFileSync(path.join(sets, '1-1_thumb.jpg')))
          .metadata()
          .catch(() => /** @type {null} */ (null)),
      ).catch(() => /** @type {null} */ (null));
      if (!meta) await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(meta, 'the preview stays unreadable for the service');
    assert.ok(meta.width <= 200, `the preview is ${meta.width} wide`);
    const r = await get('/images/sets/1-1_thumb.jpg');
    assert.equal(r.status, 200);
    assert.ok(r.body.length < ORIGINAL.length, 'the next request still gets the original');
  });

  await t.test('unreadable preview without original: via the proxy', async () => {
    const r = await get('/images/sets/2-1_thumb.jpg');
    assert.equal(r.status, 302);
    assert.match(r.location ?? '', /^\/api\/v2\/img-proxy\?url=https%3A%2F%2Fcdn\.rebrickable\.com/);
  });

  await t.test('unreadable preview and nothing else: 404', async () => {
    assert.equal((await get('/images/sets/3-1_thumb.jpg')).status, 404);
  });

  await t.test('empty preview: the original goes out', async () => {
    const r = await get('/images/sets/4-1_thumb.jpg');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, ORIGINAL);
    const size = () => fs.statSync(path.join(sets, '4-1_thumb.jpg')).size;
    for (let i = 0; i < 100 && !size(); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(size() > 0, 'the empty preview is not rebuilt');
  });

  await t.test('a readable preview goes out itself', async () => {
    const r = await get('/images/sets/5-1_thumb.jpg');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, PREVIEW);
  });

  await t.test('unreadable original: via the proxy instead of 500', async () => {
    const r = await get('/images/sets/6-1.jpg');
    assert.equal(r.status, 302);
    assert.match(r.location ?? '', /6-1\.jpg$/);
  });

  await t.test('empty original: via the proxy, for the original and for its preview', async () => {
    for (const p of ['/images/sets/7-1.jpg', '/images/sets/7-1_thumb.jpg']) {
      const r = await get(p);
      assert.equal(r.status, 302, `${p}: ${r.status} with ${r.body.length} bytes`);
      assert.match(r.location ?? '', /7-1\.jpg$/);
    }
  });

  await t.test('an empty original is not complete, even with a preview', async () => {
    const { setImageComplete } = _req('src/images/setImages.js');
    assert.equal(await asService(() => setImageComplete('8-1')), false);
    assert.equal(await asService(() => setImageComplete('5-1')), true);
  });

  await t.test('the image job replaces an empty original', async tt => {
    const { downloadSetImage } = _req('src/images/setImages.js');
    testSources(tt, { fetchImage: async () => ({ status: 200, body: ORIGINAL }) });
    const url = 'https://cdn.rebrickable.com/media/sets/8-1.jpg';
    assert.equal(await asService(() => downloadSetImage(url, '8-1')), '/images/sets/8-1.jpg');
    assert.deepEqual(fs.readFileSync(path.join(sets, '8-1.jpg')), ORIGINAL, 'the empty file was kept');
  });
});
