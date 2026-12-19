/**
 * The SPA catch-all of startup/app.ts also matches the bare root, which the Express 5 pattern syntax
 * would have silently cost. A missing file (a path with an extension) is 404, not the start page;
 * the web manifest and its icons are real files the start page links.
 *
 * Counter-checks (seen red):
 *   A  the catch-all back to '/*splat' → red, 404 on `/`.
 *   B  the 404 for paths with an extension removed → red: “a missing file is 404” (200 text/html)
 *   C  manifest.webmanifest deleted → red: “manifest and icons” (404)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
test.after(() => db.pool.end().catch(() => {}));

test('the start page is reachable with and without a path', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { base } = testServer(_req, { t });
  for (const p of ['/', '/start', '/deep/inside', '/reset-password']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, `${p}: ${r.status}`);
    assert.match(r.headers.get('content-type') ?? '', /text\/html/, p);
  }
});

test('a missing file is 404; manifest and icons are served', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { base } = testServer(_req, { t });
  const sharp = require('sharp');

  await t.test('a missing file is 404', async () => {
    for (const p of ['/nope.js', '/deep/missing.png', '/robots.txt']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, p);
      assert.doesNotMatch(r.headers.get('content-type') ?? '', /text\/html/, p);
    }
  });

  await t.test('manifest and icons', async () => {
    const page = await (await fetch(base + '/')).text();
    assert.match(page, /<link rel="manifest" href="\/manifest\.webmanifest[^"]*">/);
    const touch = /<link rel="apple-touch-icon" href="([^"]+)">/.exec(page);
    assert.ok(touch, 'no apple-touch-icon');
    const r = await fetch(base + '/manifest.webmanifest');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /application\/manifest\+json/);
    const manifest = await r.json();
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.display, 'standalone');
    const icons = [...manifest.icons, { src: touch[1], sizes: '180x180', purpose: 'any' }];
    assert.deepEqual(
      manifest.icons.map((/** @type {{ sizes: string, purpose: string }} */ i) => `${i.sizes} ${i.purpose}`),
      ['192x192 any', '512x512 any', '512x512 maskable'],
    );
    for (const icon of icons) {
      const f = await fetch(base + icon.src);
      assert.equal(f.status, 200, icon.src);
      assert.equal(f.headers.get('content-type'), 'image/png', icon.src);
      const m = await sharp(Buffer.from(await f.arrayBuffer())).metadata();
      assert.equal(`${m.width}x${m.height}`, icon.sizes, icon.src);
    }
  });
});
