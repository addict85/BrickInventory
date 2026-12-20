/**
 * A preview is cut from ONE decode of the original: the JPEG/PNG fallback at 200 px and WebP at 200 and
 * 400 px for srcset. A preview from before the variants gets them added; a WebP the browser asks for that
 * does not exist yet sends it to the fallback. The UI offers the variants in srcset with sizes.
 *
 * Counter-checks (each alone):
 *   A  decodeFitted() called once per output again (writeWebp/writeFallback open `source` themselves) → red:
 *      “the original is decoded once”
 *   B  writePreviews() without the 400 px WebP → red: “WebP at 200 and 400 px”
 *   C  in previewFrom() the early return back to `if (fallbackThere) return thumbWeb` → red: “an old
 *      preview gets its variants”
 *   D  the webp branch in deliverImage() removed → red: “a missing WebP sends the browser to the fallback”
 *      (404)
 *   E  previewSrcset() returning '' → red: “a local preview offers WebP in srcset”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-preview-webp-'));
process.env.APP_ROOT = root;
const ROOT = path.join(__dirname, '..', '..');

// Counts the images sharp opens from a path, before any module under test loads sharp.
const sharpPath = require.resolve(path.join(ROOT, 'node_modules', 'sharp'));
const realSharp = require(sharpPath);
/** @type {string[]} */
const opened = [];
const sharpModule = require.cache[sharpPath];
if (!sharpModule) throw new Error('sharp is not in the module cache');
sharpModule.exports = Object.assign((/** @type {any[]} */ ...a) => {
  if (typeof a[0] === 'string') opened.push(a[0]);
  return realSharp(...a);
}, realSharp);

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const sets = path.join(root, 'data', 'images', 'sets');
fs.mkdirSync(sets, { recursive: true });
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

/** @param {string} file */
const meta = file => realSharp(fs.readFileSync(file)).metadata();

test('one decode gives the fallback and WebP at 200 and 400 px', async () => {
  const { previewFrom } = _req('src/images/thumbs.js');
  const original = path.join(sets, '10-1.jpg');
  fs.writeFileSync(
    original,
    await realSharp({ create: { width: 900, height: 600, channels: 3, background: '#2a6' } })
      .jpeg()
      .toBuffer(),
  );
  opened.length = 0;
  assert.equal(await previewFrom('/images/sets/10-1.jpg'), '/images/sets/10-1_thumb.jpg');
  assert.deepEqual(
    opened.filter(f => f === original),
    [original],
    'the original is decoded once',
  );
  const [fallback, small, large] = await Promise.all(
    ['10-1_thumb.jpg', '10-1_thumb.webp', '10-1_thumb-400.webp'].map(f => meta(path.join(sets, f))),
  );
  assert.deepEqual([fallback.format, fallback.width], ['jpeg', 200]);
  assert.deepEqual(
    [small.format, small.width, large.format, large.width],
    ['webp', 200, 'webp', 400],
    'WebP at 200 and 400 px',
  );
  assert.deepEqual(
    fs.readdirSync(sets).filter(f => f.includes('.tmp')),
    [],
  );
});

test('a transparent image keeps its transparency in every preview', async () => {
  const { previewFrom } = _req('src/images/thumbs.js');
  fs.writeFileSync(
    path.join(sets, '11-1.png'),
    await realSharp({ create: { width: 500, height: 500, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer(),
  );
  await previewFrom('/images/sets/11-1.png');
  const fallback = await meta(path.join(sets, '11-1_thumb.jpg'));
  const small = await meta(path.join(sets, '11-1_thumb.webp'));
  assert.equal(fallback.format, 'png', 'a transparent fallback stays PNG under the _thumb.jpg name');
  assert.equal(small.hasAlpha, true);
});

test('an old preview gets its variants, the fallback stays untouched', async () => {
  const { previewFrom } = _req('src/images/thumbs.js');
  const original = await realSharp({ create: { width: 600, height: 400, channels: 3, background: '#a22' } })
    .jpeg()
    .toBuffer();
  fs.writeFileSync(path.join(sets, '12-1.jpg'), original);
  const old = await realSharp(original).resize(200).jpeg({ quality: 50 }).toBuffer();
  fs.writeFileSync(path.join(sets, '12-1_thumb.jpg'), old);
  await previewFrom('/images/sets/12-1.jpg');
  assert.ok(fs.existsSync(path.join(sets, '12-1_thumb-400.webp')), 'an old preview gets its variants');
  assert.deepEqual(fs.readFileSync(path.join(sets, '12-1_thumb.jpg')), old);
});

test('a missing WebP sends the browser to the fallback and is built on the side', async t => {
  const express = require('express');
  const { deliverImage } = _req('src/images/http/imageDelivery.js');
  const original = await realSharp({ create: { width: 600, height: 400, channels: 3, background: '#22a' } })
    .jpeg()
    .toBuffer();
  fs.writeFileSync(path.join(sets, '13-1.jpg'), original);
  fs.writeFileSync(path.join(sets, '13-1_thumb.jpg'), await realSharp(original).resize(200).jpeg().toBuffer());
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
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  const r = await fetch(`http://127.0.0.1:${port}/images/sets/13-1_thumb-400.webp`, { redirect: 'manual' });
  assert.equal(r.status, 302, 'a missing WebP sends the browser to the fallback');
  assert.equal(r.headers.get('location'), '/images/sets/13-1_thumb.jpg');
  for (let i = 0; i < 100 && !fs.existsSync(path.join(sets, '13-1_thumb-400.webp')); i++)
    await new Promise(done => setTimeout(done, 50));
  const built = await fetch(`http://127.0.0.1:${port}/images/sets/13-1_thumb-400.webp`, { redirect: 'manual' });
  assert.equal(built.status, 200);
  assert.equal(built.headers.get('content-type'), 'image/webp');
});

test('the gallery offers WebP in srcset with sizes, the JPEG stays in src', async () => {
  const { openUi, waitFor } = require('../helpers/ui');
  const SET = {
    set_number: '10-1',
    name: 'Vorschau',
    year: 2026,
    quantity: 1,
    image_local: '/images/sets/10-1_thumb.jpg',
  };
  const { w, d } = await openUi({ '/v2/sets': { success: true, total: 1, themes: [], sets: [SET] } });
  try {
    const sel = '#gallery img[src="/images/sets/10-1_thumb.jpg"]';
    assert.ok(await waitFor(() => !!d.querySelector(sel)), 'the gallery shows the local preview');
    const img = /** @type {Element} */ (d.querySelector(sel));
    assert.equal(
      img.getAttribute('srcset'),
      '/images/sets/10-1_thumb.webp 200w, /images/sets/10-1_thumb-400.webp 400w',
      'a local preview offers WebP in srcset',
    );
    assert.equal(img.getAttribute('sizes'), '(max-width: 600px) 50vw, 240px');
  } finally {
    w.close();
  }
});
