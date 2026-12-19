/**
 * The add dialog shows a set's image before the set exists: through the image proxy, straight
 * from the CDN (a local CDN here, helpers/https-stub.js). Adding the set then stores that copy
 * under images/sets with its preview, without asking the CDN a second time — which refuses the
 * server's own fetch where the proxy got through (simulated by 403 after the first fetch).
 *
 * Counter-checks (03.12.2026, each alone):
 *   A  downloadSetImage() without fromProxyCache() → red “adding stores the copy the dialog
 *      showed” (the second fetch gets 403, no image under images/sets)
 *   B  setImagePlan() without the setNumberInScope() check → red “before adding, nothing is
 *      stored for every account” (the proxy copies the image to images/sets right away)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.IMAGE_FETCHES_PER_MINUTE = '1000';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { httpsStub } = require('../helpers/https-stub');
const { until } = require('../helpers/time');

test('the add dialog shows the image via the proxy, adding keeps that copy', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const SN = `5${process.pid % 100000}81-1`;
  const URL_ = `https://cdn.rebrickable.com/media/sets/${SN}.jpg`;
  const name = `aip-${process.pid}`;
  const { SET_IMAGES_DIR } = _req('src/infra/appPaths.js');
  const { proxyCachePathFor } = _req('src/images/images.js');
  const stored = path.join(SET_IMAGES_DIR, `${SN}.jpg`);
  const preview = path.join(SET_IMAGES_DIR, `${SN}_thumb.jpg`);
  const cached = /** @type {string} */ (proxyCachePathFor(URL_));

  const sharp = require('sharp');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-addimg-'));
  await sharp({ create: { width: 800, height: 600, channels: 4, background: '#aa3322' } }).toFile(
    path.join(tmp, 'set.png'),
  );
  const IMAGE = fs.readFileSync(path.join(tmp, 'set.png'));

  // The first fetch succeeds, every later one is refused like the CDN's bot detection.
  let imageFetches = 0;
  await httpsStub(t, (call, res) => {
    if (call.host !== 'cdn.rebrickable.com') return void res.writeHead(404).end();
    imageFetches++;
    if (imageFetches > 1) return void res.writeHead(403).end();
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(IMAGE.length) });
    res.end(IMAGE);
  });
  testSources(t, {
    fetchSet: async (/** @type {number} */ n) => ({
      set_num: n,
      name: 'Inside Santa',
      year: 2026,
      theme_id: 1,
      num_parts: 135,
      set_img_url: URL_,
    }),
    getThemeName: async () => 'Promotional',
    brickset: { setDetails: async () => /** @type {null} */ (null) },
  });

  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [name],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    for (const q of ['DELETE FROM set_catalog WHERE set_number = $1', 'DELETE FROM rb_sets WHERE set_num = $1'])
      await db.run(q, [SN]).catch(() => {});
    for (const f of [stored, preview, cached, `${cached}.ct`, `${cached}_thumb.jpg`, tmp])
      fs.rmSync(f, { recursive: true, force: true });
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: name }, t });

  await t.test('the dialog gets the CDN image through the proxy', async () => {
    const r = await fetch(`${base}/api/v2/img-proxy?url=${encodeURIComponent(URL_)}`);
    assert.equal(r.status, 200);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(IMAGE), 'not the CDN image');
    assert.ok(await until(() => fs.existsSync(cached)), 'the proxy kept no copy');
  });

  await t.test('before adding, nothing is stored for every account', () => {
    assert.equal(fs.existsSync(stored), false);
  });

  await t.test('adding stores the copy the dialog showed, with its preview', async () => {
    const r = await fetch(`${base}/api/v2/sets/add-stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ set_number: SN, quantity: 1 }),
    });
    const text = await r.text();
    assert.equal(r.status, 200, text);
    assert.ok(fs.existsSync(stored), `no image under images/sets (CDN asked ${imageFetches}×)`);
    assert.ok(fs.readFileSync(stored).equals(IMAGE), 'a different image was stored');
    assert.equal(imageFetches, 1, 'the CDN was asked again');
    assert.ok(await until(() => fs.existsSync(preview), 15000), 'no preview was made');
    const row = await db.get('SELECT image_local FROM set_catalog WHERE set_number = $1', [SN]);
    assert.equal(row?.image_local, `/images/sets/${SN}.jpg`);
  });
});
