/**
 * Set images in the finance table, real app in real Chrome: a row shows the preview, and if the
 * preview does not load (the server answered 500 for previews of another owner), the original
 * follows as in the gallery instead of the placeholder.
 *
 * Counter-checks:
 *   A  (seen red 05.12.2026) in setImage() (public/js/components/finance-rows.js) the `orig:` removed → red:
 *      “a failing preview is followed by the original” (placeholder instead of the image).
 *   B  (20.12.2026) in image-events.js the error handler no longer drops `srcset` → red: the same test (the
 *      failing WebP variant stays, src never changes to the original).
 *
 * Skipped without Chrome (CHROME_BIN). Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { holdsSet, catalogSet } = require('../helpers/inventory');

const SETS_DIR = path.join(__dirname, '..', '..', 'data', 'images', 'sets');

test('finance table shows the set images', { concurrency: 1, timeout: 300_000 }, async t => {
  const sharp = require('sharp');
  const fine = `7${process.pid}1-1`;
  const failing = `7${process.pid}2-1`;
  const original = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#c33' } })
    .jpeg()
    .toBuffer();
  const preview = await sharp(original).resize(200).jpeg().toBuffer();
  fs.mkdirSync(SETS_DIR, { recursive: true });
  /** @type {string[]} */
  const files = [];
  const put = (/** @type {string} */ name, /** @type {Buffer} */ content) => {
    fs.writeFileSync(path.join(SETS_DIR, name), content);
    files.push(path.join(SETS_DIR, name));
  };
  for (const nr of [fine, failing]) {
    put(`${nr}.jpg`, original);
    put(`${nr}_thumb.jpg`, preview);
  }
  t.after(() => {
    for (const f of files) fs.rmSync(f, { force: true });
  });

  const app = await startApp(t, {
    name: `finimg_${process.pid}`,
    holding: async (db, uid) => {
      for (const nr of [fine, failing]) {
        await catalogSet(db, nr, { name: `Bild ${nr}`, year: 2025, image_local: `/images/sets/${nr}.jpg` });
        await holdsSet(db, uid, nr, 1, { price: 10 });
      }
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // The previews of one set (WebP variants and JPEG) fail as they did for a file of another owner.
  const answered = new Map();
  await b.tab('Fetch.enable', { patterns: [{ urlPattern: `*${failing}_thumb*`, requestStage: 'Request' }] });
  b.listener.push(d => {
    if (d.method === 'Fetch.requestPaused')
      b.tab('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 500, body: '' }).catch(() => {});
    if (d.method === 'Network.responseReceived' && d.params.type === 'Image')
      answered.set(new URL(d.params.response.url).pathname, d.params.response.status);
  });
  // The gallery at the start already loaded both previews; without the cache and freshly on the
  // finance view, the table asks the server itself.
  await b.tab('Network.setCacheDisabled', { cacheDisabled: true });
  await b.evaluate(`location.hash = '#/finanzen'; location.reload(); true`);
  await settle();
  await until(`document.querySelectorAll('[data-fin-kind="sets"] tbody tr').length === 2`, 'sets in the finance table');
  /** @param {string} nr */
  const cell = nr =>
    `(() => { const tr = document.querySelector('[data-fin-kind="sets"] tr[data-arg="${nr}"]');
      const img = tr?.querySelector('td.fin-image img:not([src*="set-placeholder"])');
      return img ? { src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 } : null; })()`;

  await t.test('the row shows the preview', async () => {
    await until(`${cell(fine)}?.loaded === true`, 'preview loaded', 100).catch(() => {});
    const shown = await b.evaluate(cell(fine));
    // The preview carries its content stamp (`?v=`), so the browser may keep it.
    assert.match(shown?.src ?? '', new RegExp(`^/images/sets/${fine}_thumb\\.jpg\\?v=[0-9a-z]+$`));
    assert.equal(shown?.loaded, true);
    // The browser takes a WebP variant of the srcset (or the JPEG it is redirected to while missing).
    const previews = [...answered].filter(([p]) => p.startsWith(`/images/sets/${fine}_thumb`));
    assert.ok(
      previews.length > 0 && previews.every(([, status]) => status === 200),
      `preview answers: ${JSON.stringify(previews)}`,
    );
  });

  await t.test('a failing preview is followed by the original', async () => {
    // One retry after a second, then the original (actions.js).
    await until(`${cell(failing)}?.loaded === true`, 'original loaded', 100).catch(() => {});
    assert.deepEqual(await b.evaluate(cell(failing)), { src: `/images/sets/${failing}.jpg`, loaded: true });
    assert.equal(answered.get(`/images/sets/${failing}_thumb.jpg`), 500);
    assert.equal(answered.get(`/images/sets/${failing}.jpg`), 200);
  });
});
