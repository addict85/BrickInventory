/**
 * A preview on a network mount (NFS) whose handle went stale: the first open fails with errno -116 (ESTALE,
 * which Node names only by number), a second open finds the file. The preview is served instead of being
 * reported as unreadable and replaced by the original.
 *
 * Counter-checks (each alone):
 *   A  openReading() without the retry (one fs.promises.open) → red: "a stale handle is opened again"
 *      (null instead of image/jpeg)
 *   B  the retry on every error, not only ESTALE → red: "any other error is not retried" (two opens instead of one)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const _req = require('../helpers/sources').buildAndRequire();
const thumbs = _req('src/images/thumbs.js');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

/** fs.promises.open failing once per file with [error], counting every call. @param {any} t @param {any} error */
function failingOnce(t, error) {
  const original = fs.promises.open;
  const calls = { n: 0 };
  let failed = false;
  fs.promises.open = /** @type {any} */ (
    async (/** @type {any[]} */ ...args) => {
      calls.n++;
      if (!failed) {
        failed = true;
        throw error;
      }
      return original.apply(fs.promises, /** @type {any} */ (args));
    }
  );
  t.after(() => {
    fs.promises.open = original;
  });
  return calls;
}

/** @param {any} t */
function previewFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-'));
  const file = path.join(dir, 'x_thumb.jpg');
  fs.writeFileSync(file, JPEG);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

test('a stale handle is opened again', async t => {
  const file = previewFile(t);
  const calls = failingOnce(t, Object.assign(new Error('Unknown system error -116'), { errno: -116 }));
  assert.equal(await thumbs.usablePreviewType(file), 'image/jpeg');
  assert.equal(calls.n, 2);
});

test('any other error is not retried', async t => {
  const file = previewFile(t);
  const calls = failingOnce(t, Object.assign(new Error('permission denied'), { code: 'EACCES', errno: -13 }));
  assert.equal(await thumbs.usablePreviewType(file), null);
  assert.equal(calls.n, 1);
});
