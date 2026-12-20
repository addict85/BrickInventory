/**
 * The image guard (src/images/imageGuard.ts) reads the dimensions from the header alone: PNG, GIF and the
 * JPEG segments up to the SOF marker, past fill bytes, markers without a length and the C4 table. A file
 * too short, an unknown format and a broken segment length each have their answer. Without a server.
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  jpegSize treats 0xC4 as a SOF marker → red “JPEG: along the segments …” (the table's bytes as size)
 *   B  jpegSize without the `len < 2` stop → red “JPEG: along the segments …” (endless loop cut by the timeout)
 *   C  readableImage lets a 0 × 0 header count as too large → red “readableImage: too short …”
 *   D  imageFilePresent without the minimum size → red “imageFilePresent: an empty download …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const G = _req('src/images/imageGuard.js');

/** The first 24 bytes of a PNG with the given IHDR size. @param {number} width @param {number} height */
function png(width, height) {
  const b = Buffer.alloc(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

test('PNG and GIF: the size from fixed offsets', () => {
  assert.deepEqual(G.imageSize(png(300, 200)), { width: 300, height: 200 });
  const gif = Buffer.alloc(12);
  gif.write('GIF89a', 0, 'ascii');
  gif.writeUInt16LE(640, 6);
  gif.writeUInt16LE(480, 8);
  assert.deepEqual(G.imageSize(gif), { width: 640, height: 480 });
  assert.equal(G.imageSize(png(1, 1).subarray(0, 20)), null, 'a cut PNG header is no PNG');
  assert.equal(G.imageSize(Buffer.from('hello world, no image')), null);
});

test('JPEG: along the segments up to the SOF marker', () => {
  const jpeg = Buffer.from([
    ...[0xff, 0xd8],
    0x00, // fill byte
    ...[0xff, 0x01], // TEM, no length
    ...[0xff, 0xd0], // RST0, no length
    ...[0xff, 0xe0, 0x00, 0x04, 0xaa, 0xbb], // APP0
    ...[0xff, 0xc4, 0x00, 0x03, 0xcc], // DHT: no SOF despite its number
    ...[0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03],
    ...Array(10).fill(0),
  ]);
  assert.deepEqual(G.imageSize(jpeg), { width: 640, height: 480 });
  const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, ...Array(10).fill(0)]);
  assert.equal(G.imageSize(broken), null, 'a segment length below 2 ends the search');
  assert.equal(G.imageSize(Buffer.from([0xff, 0xd8, 0, 0])), null, 'too short for any segment');
});

test('readableImage: too short, unknown, without size, too large', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  /** @param {string} name @param {Buffer} content */
  const file = (name, content) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, content);
    return p;
  };
  assert.equal(await G.readableImage(path.join(dir, 'fehlt.png')), false, 'a missing file');
  assert.equal(await G.readableImage(file('kurz.png', Buffer.from([1, 2, 3]))), false);
  assert.equal(await G.readableImage(file('fremd.bin', Buffer.alloc(32, 7))), true, 'unknown: sharp decides');
  assert.equal(await G.readableImage(file('null.png', png(0, 0))), true, 'no size: sharp decides');
  assert.equal(await G.readableImage(file('klein.png', png(100, 100))), true);
  assert.equal(await G.readableImage(file('bombe.png', png(10_000, 10_000))), false);
});

test('imageFilePresent: an empty download counts as missing', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-present-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'leer.jpg'), Buffer.alloc(5));
  fs.writeFileSync(path.join(dir, 'gut.jpg'), Buffer.alloc(20));
  assert.equal(await G.imageFilePresent(path.join(dir, 'leer.jpg')), false);
  assert.equal(await G.imageFilePresent(path.join(dir, 'gut.jpg')), true);
  assert.equal(await G.imageFilePresent(dir), false, 'a directory is no image');
  assert.equal(await G.imageFilePresent(path.join(dir, 'fehlt.jpg')), false);
});
