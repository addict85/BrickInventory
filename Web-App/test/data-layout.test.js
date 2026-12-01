/**
 * Order under data/ — images separated by kind, instructions without "shared".
 *
 * What daten-rechte creates is asserted by compose-hardening.test.js, which runs
 * data-permissions.sh.
 *
 * Counter-check (measured on 25.10.): always PART_IMAGES_DIR in downloadImage()
 * → red: “minifigure image not in the minifigure folder".
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('part and figure images land in separate folders', async t => {
  // On behavior: downloadImage() with a rebuilt https.get (without network).
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
  const _req = require('./helpers/sources').buildAndRequire();
  const { downloadImage } = _req('src/catalog/partsEnrichment.js');
  const { PART_IMAGES_DIR, MINIFIG_IMAGES_DIR } = _req('src/infra/appPaths.js');
  const https = require('node:https');
  const { Readable } = require('node:stream');
  const { EventEmitter } = require('node:events');
  const original = https.get;
  /** @type {any} */ (https).get = (_a, _o, cb) => {
    const req = Object.assign(new EventEmitter(), { setTimeout: () => req, destroy: () => {} });
    setImmediate(() =>
      cb(
        Object.assign(Readable.from([Buffer.from('PNG')]), {
          statusCode: 200,
          headers: { 'content-type': 'image/png' },
        }),
      ),
    );
    return req;
  };
  const NUM = `ordnertest${process.pid}`;
  t.after(() => {
    https.get = original;
    for (const d of [PART_IMAGES_DIR, MINIFIG_IMAGES_DIR]) fs.rmSync(path.join(d, `${NUM}_0.png`), { force: true });
  });
  const cdn = 'https://cdn.rebrickable.com/media/x.png';
  assert.equal(
    await downloadImage(cdn, NUM, 0, 'minifig'),
    `/images/minifigs/${NUM}_0.png`,
    'Web path does not follow the kind',
  );
  assert.ok(fs.existsSync(path.join(MINIFIG_IMAGES_DIR, `${NUM}_0.png`)), 'Minifig image not in the minifig folder');
  assert.equal(await downloadImage(cdn, NUM, 0, 'part'), `/images/parts/${NUM}_0.png`);
  assert.ok(fs.existsSync(path.join(PART_IMAGES_DIR, `${NUM}_0.png`)), 'Part image not in the parts folder');
  // The only call for minifigures sits in the image background run.
  assert.match(
    read('src/catalog/imageFollowUp.ts'),
    /downloadImage\(kx, f\.image_url, f\.fig_number, 0, 'minifig'\)/,
    'The minifig download must pass the kind — otherwise minifigs end up with the parts again',
  );
});
