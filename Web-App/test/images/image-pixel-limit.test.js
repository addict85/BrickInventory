/**
 * Decompression bombs: no decoder takes an image above MAX_PIXELS (40 MP). sharp refuses by
 * itself (limitInputPixels) also for formats the header check does not know (WebP), and
 * writePreview() checks the header first, whoever calls it (the image proxy calls it directly).
 *
 * Counter-checks (A measured 30.11.2026, B 06.12.2026, each alone, dist rebuilt), in src/images/thumbs.ts:
 *   A  `limitInputPixels: MAX_PIXELS` removed → red: “sharp refuses a WebP above the limit”
 *      (the 41 MP image gets a preview)
 *   B  the readableImage() check in writePreview() removed → red: “the preview checks the header first”
 *      (sharp opens the crafted 30 000 × 30 000 PNG and fails with its own error)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const _req = require('../helpers/sources').buildAndRequire();
const sharp = require('sharp');
const { DATA_DIR } = _req('src/infra/appPaths.js');
const { previewFrom, writePreview } = _req('src/images/thumbs.js');
const { MAX_PIXELS } = _req('src/images/imageGuard.js');
const dir = path.join(DATA_DIR, 'images', 'sets');

/** A PNG whose IHDR claims huge dimensions; the data behind it is junk.
 * @param {number} width
 * @param {number} height
 */
function craftedPng(width, height) {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr.set([8, 6, 0, 0, 0], 16);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.alloc(64, 0xab)]);
}

test('sharp refuses a WebP above the limit, a smaller one still works', async () => {
  fs.mkdirSync(dir, { recursive: true });
  const name = `zz-pixel-${process.pid}`;
  const big = path.join(dir, `${name}.webp`),
    small = path.join(dir, `${name}-s.webp`);
  const side = Math.ceil(Math.sqrt(MAX_PIXELS)) + 10;
  /** @param {number} w @param {number} h */
  const solid = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#2a6' } });
  await solid(side, side).webp({ lossless: true, effort: 0 }).toFile(big);
  await solid(400, 300).webp().toFile(small);
  try {
    assert.equal(await previewFrom(`/images/sets/${name}.webp`), null, 'a preview of a 41 MP image');
    assert.equal(fs.existsSync(path.join(dir, `${name}_thumb.jpg`)), false);
    assert.equal(await previewFrom(`/images/sets/${name}-s.webp`), `/images/sets/${name}-s_thumb.jpg`);
  } finally {
    for (const f of [big, small, path.join(dir, `${name}_thumb.jpg`), path.join(dir, `${name}-s_thumb.jpg`)])
      fs.rmSync(f, { force: true });
  }
});

test('the preview checks the header first', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-limit-'));
  const source = path.join(d, 'bomb.png');
  fs.writeFileSync(source, craftedPng(30_000, 30_000));
  try {
    await assert.rejects(writePreview(source, path.join(d, 'out.png'), 200), /over 40000000 pixels/);
    assert.equal(fs.existsSync(path.join(d, 'out.png')), false);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});
