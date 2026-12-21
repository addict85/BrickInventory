/**
 * Image paths in lists are resolved without synchronous disk access: a list checks its previews ahead
 * (preloadImageLocals), a row that slipped past gets the original at once and the preview from the next
 * call on, and a single image (imageIfPresent) is checked asynchronously. The ban on `*Sync(` itself is
 * Biome's (biome/sync-fs.grit), not this test's.
 *
 * Counter-checks (each alone):
 *   A  resolveImageLocal() back to `fs.existsSync(t.thumbFs)` on a miss → red: “a miss answers with the
 *      original” (the preview comes at once)
 *   B  the `void preloadImageLocals([localPath])` in resolveImageLocal() removed → red: “the next call
 *      knows the preview”
 *   C  imageIfPresent() without its preloadImageLocals() → red: “a single image prefers its preview”
 *   D  (20.12.2026) resolveImageLocal() without the `?v=` stamp → red: the first equality of “a list
 *      checks its previews ahead …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const _req = require('../helpers/sources').buildAndRequire();
const { IMAGES_DIR } = _req('src/infra/appPaths.js');
const images = _req('src/images/images.js');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

/** An original with its preview under images/sets, removed after the test. @param {any} t @param {string} name */
function withPreview(t, name) {
  const dir = path.join(IMAGES_DIR, 'sets');
  fs.mkdirSync(dir, { recursive: true });
  const original = path.join(dir, `${name}.jpg`);
  const preview = path.join(dir, `${name}_thumb.jpg`);
  fs.writeFileSync(original, JPEG);
  fs.writeFileSync(preview, JPEG);
  t.after(() => {
    fs.rmSync(original, { force: true });
    fs.rmSync(preview, { force: true });
  });
  // The list hands out the preview with its content stamp, the mtime in base 36 (imageStamp()).
  const stamp = Math.floor(fs.statSync(preview).mtimeMs).toString(36);
  return { web: `/images/sets/${name}.jpg`, thumb: `/images/sets/${name}_thumb.jpg?v=${stamp}` };
}

test('a list checks its previews ahead and then resolves each row from memory', async t => {
  const a = withPreview(t, `async-list-a-${process.pid}`);
  const b = withPreview(t, `async-list-b-${process.pid}`);
  await images.preloadImageLocals([a.web, b.web, null]);
  assert.equal(images.resolveImageLocal(a.web), a.thumb);
  assert.equal(images.resolveImageLocal(b.web), b.thumb);
  assert.equal(images.resolveImageLocal(null), null);
});

test('a row that slipped past does not wait for the disk', async t => {
  const c = withPreview(t, `async-miss-${process.pid}`);
  assert.equal(images.resolveImageLocal(c.web), c.web, 'a miss answers with the original');
  for (let i = 0; i < 50 && images.resolveImageLocal(c.web) !== c.thumb; i++) await sleep(10);
  assert.equal(images.resolveImageLocal(c.web), c.thumb, 'the next call knows the preview');
});

test('a single image is checked asynchronously and prefers its preview', async t => {
  const d = withPreview(t, `async-single-${process.pid}`);
  const pending = images.imageIfPresent(d.web);
  assert.ok(pending instanceof Promise, 'imageIfPresent answers with a promise');
  assert.equal(await pending, d.thumb, 'a single image prefers its preview');
  assert.equal(await images.imageIfPresent(`/images/sets/missing-${process.pid}.jpg`), null);
});
