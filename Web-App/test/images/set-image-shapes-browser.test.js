/**
 * Set images of different shapes (landscape, portrait, square, very wide, small with transparency) are
 * shown whole, in the preview too, in real Chrome, in the household with a sub-account.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle or dist rebuilt):
 *   A  thumbs.ts again fit: 'cover' (dist rebuilt) → red: “images of different shapes” (r25breit-1: preview 1:1
 *      instead of 8:1)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold, catalogSet, holdsSet } = require('../helpers/inventory');
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;
const ROOT = path.join(__dirname, '..', '..');

/** @param {number | boolean} width @param {number | boolean} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: phone ? 844 : 900,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

/** @param {string} hash @param {string} ready @param {string} was
 * @param {import('../helpers/app-browser').App} a
 */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** A PNG with an alpha channel; `farbe(x, y, border)` returns [r, g, b, a]. The red border shows whether something is cut off.
 * @param {number} w
 * @param {number} h
 * @param {(x: number, y: number, rand: boolean) => number[]} color
 */
function png(w, h, color) {
  /** @param {string} kind @param {Buffer} data */
  const block = (kind, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const content = Buffer.concat([Buffer.from(kind), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(zlib.crc32(content));
    return Buffer.concat([len, content, checksum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      raw.set(color(x, y, x < 2 || y < 2 || x >= w - 2 || y >= h - 2), y * (w * 4 + 1) + 1 + x * 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    block('IHDR', head),
    block('IDAT', zlib.deflateSync(raw)),
    block('IEND', Buffer.alloc(0)),
  ]);
}
const full = (/** @type {number} */ _x, /** @type {number} */ _y, /** @type {boolean} */ rand) =>
  rand ? [255, 0, 0, 255] : [40, 120, 200, 255];
const transparent = (/** @type {number} */ x, /** @type {number} */ y, /** @type {boolean} */ rand) =>
  rand ? [255, 0, 0, 255] : (x + y) % 2 ? [0, 0, 0, 0] : [200, 40, 40, 255];
/** Number, width, height, pattern: landscape, portrait, square, very wide, small with transparency. */
/** @type {[string, number, number, (x: number, y: number, rand: boolean) => number[]][]} */
const IMAGES = [
  ['r25quer-1', 400, 200, full],
  ['r25hoch-1', 200, 400, full],
  ['r25quadrat-1', 300, 300, full],
  ['r25breit-1', 800, 100, full],
  ['r25klein-1', 32, 32, transparent],
];

/** How the app stores its set images: <nr>.jpg under data/images/sets, the preview next to it (vorschauErzeugenAus).
 * @param {import('node:test').TestContext} t
 * @param {import('../helpers/db').TestDb} db
 * @param {number} uid
 * @param {import('../helpers/sources').DistRequire} req
 */
async function putImages(t, db, uid, req) {
  const dir = path.join(ROOT, 'data', 'images', 'sets');
  fs.mkdirSync(dir, { recursive: true });
  const route = () => {
    for (const [nr] of IMAGES)
      for (const file of [`${nr}.jpg`, `${nr}_thumb.jpg`]) fs.rmSync(path.join(dir, file), { force: true });
  };
  route();
  t.after(route);
  for (const [nr, w, h, f] of IMAGES) {
    fs.writeFileSync(path.join(dir, `${nr}.jpg`), png(w, h, f));
    assert.ok(await req('src/images/thumbs.js').previewFrom(`/images/sets/${nr}.jpg`), `preview ${nr}`);
    await catalogSet(db, nr, { name: `Bildprobe ${nr}`, year: 2020, theme: 'Bildprobe', pieces: 100 });
    await db.run('UPDATE set_catalog SET image_local = $2 WHERE set_number = set_number_with_version($1)', [
      nr,
      `/images/sets/${nr}.jpg`,
    ]);
    await holdsSet(db, uid, nr, 1, { price: 10, addedAt: '2026-06-03T10:00:00Z' });
  }
}

/** Per visible image: aspect ratio of the file and of the painted image (object-fit), position in the frame.
 * @param {string} sel
 */
const IMAGE_SIZE = sel => `(() => [...document.querySelectorAll(${JSON.stringify(sel)})]
  .filter(i => i.checkVisibility() && /r25/.test(i.currentSrc || i.src)).map(i => {
    const r = i.getBoundingClientRect(), s = getComputedStyle(i);
    const bw = r.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
    const bh = r.height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth);
    const file = i.naturalWidth / i.naturalHeight;
    let gw = bw, gh = bh;
    if (s.objectFit === 'contain' || s.objectFit === 'scale-down') { if (bw / bh > file) gw = bh * file; else gh = bw / file; }
    const frame = i.closest('.sci, td, .m-header, .modal').getBoundingClientRect();
    return { nr: (i.currentSrc || i.src).replace(/.*sets\\/|(_thumb(-400)?)?\\.(jpg|webp).*/g, ''), loaded: i.complete && i.naturalWidth > 0,
      file: +file.toFixed(3), painted: +(gw / gh).toFixed(3), fit: s.objectFit,
      result: r.left < frame.left - 0.5 || r.right > frame.right + 0.5 || r.top < frame.top - 0.5 || r.bottom > frame.bottom + 0.5 };
  }))()`;

/** @param {{ nr: string, loaded: boolean, file: number, painted: number, result: unknown }[]} m @param {string} where @param {number} count */
function checkImages(m, where, count) {
  assert.equal(m.length, count, `${where}: ${m.length} images instead of ${count}`);
  for (const x of m) {
    const want = IMAGES.find(([nr]) => nr === x.nr);
    assert.ok(want && x.loaded, `${where}: ${x.nr} not loaded`);
    const source = Number(want[1]) / Number(want[2]);
    // A preview may be smaller, but not shaped differently: a square one would mean „zugeschnitten“.
    assert.ok(Math.abs(x.file / source - 1) < 0.05, `${where}: ${x.nr} file ${x.file} instead of ${source} (cropped)`);
    assert.ok(
      Math.abs(x.painted / source - 1) < 0.05,
      `${where}: ${x.nr} painted ${x.painted} instead of ${source} (stretched)`,
    );
    assert.ok(!x.result, `${where}: ${x.nr} sticks out of its frame`);
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function images(_t, a) {
  const { b, until } = a;
  try {
    for (const dark of [false, true]) {
      await b.evaluate(`document.documentElement.toggleAttribute('data-dark', ${dark}); true`);
      for (const [width, phone] of [
        [1280, false],
        [390, true],
        [320, true],
      ]) {
        const where = `${width} px ${dark ? 'dark' : 'hell'}`;
        await size(b, width, phone);
        await go(a, '#/sammlung', `document.querySelectorAll('#gallery .sc').length >= 9`, 'Sammlung');
        await b.evaluate(`document.getElementById('vg').click(); true`);
        await until(`!!document.querySelector('#gallery .sgrid')`, 'Kacheln');
        await b.evaluate(`document.querySelectorAll('#gallery img').forEach(i => { i.loading = 'eager'; }); true`);
        await until(
          `[...document.querySelectorAll('#gallery .sci img')].filter(i => /r25/.test(i.src)).every(i => i.complete && i.naturalWidth)`,
          `${where}: Kachelbilder`,
        );
        checkImages(await b.evaluate(IMAGE_SIZE('#gallery .sci img')), `Kacheln ${where}`, IMAGES.length);
        // Calm grid: in one row all image areas are the same size.
        const rows = await b.evaluate(`(() => { const m = {};
          for (const k of document.querySelectorAll('#gallery .sc')) { const r = k.getBoundingClientRect(), s = k.querySelector('.sci').getBoundingClientRect();
            (m[Math.round(r.top)] ||= new Set()).add(Math.round(s.width) + 'x' + Math.round(s.height)); }
          return Object.values(m).map(s => [...s]); })()`);
        assert.ok(
          rows.every((/** @type {string[]} */ r) => r.length === 1),
          `${where}: image areas within a row differ: ${JSON.stringify(rows)}`,
        );
        if (!phone) {
          await b.evaluate(`document.getElementById('vl').click(); true`);
          await until(`!!document.querySelector('#gallery table')`, 'Tabelle');
          await b.evaluate(`document.querySelectorAll('#gallery img').forEach(i => { i.loading = 'eager'; }); true`);
          await until(
            `[...document.querySelectorAll('#gallery table img')].filter(i => /r25/.test(i.src)).every(i => i.complete && i.naturalWidth)`,
            `${where}: Tabellenbilder`,
          );
          checkImages(await b.evaluate(IMAGE_SIZE('#gallery table img')), `Tabelle ${where}`, IMAGES.length);
          await b.evaluate(`document.getElementById('vg').click(); true`);
        }
        for (const [nr] of IMAGES) {
          await b.evaluate(
            `document.querySelector('#gallery [data-click="openModal"][data-arg="${nr}"]').click(); true`,
          );
          await until(
            `(i => document.getElementById('set-modal').classList.contains('open') && /${nr}\\.jpg/.test(i.src) && i.complete && i.naturalWidth)(document.getElementById('m-img'))`,
            `${where}: Detail ${nr}`,
          );
          checkImages(await b.evaluate(IMAGE_SIZE('#m-img')), `Detail ${where}`, 1);
          await b.evaluate(CLOSE);
        }
      }
    }
  } finally {
    await b.evaluate(`document.documentElement.removeAttribute('data-dark'); true`);
    await size(b, 1280, false);
  }
}

test('set images', { concurrency: 1, timeout: 900_000 }, async t => {
  const name = `r25_${process.pid}`;
  const req = require('../helpers/sources').buildAndRequire();
  const a = await startApp(t, {
    name,
    allDesigns: true,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      await putImages(t, db, uid, req);
      await db.run(`INSERT INTO jobs (type, due_at, attempts, max_attempts, error_message)
        VALUES ('exchange_rates', NOW() + interval '5 hours', 4, 6, 'Zeitüberschreitung')`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'exchange_rates' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['images of different shapes', images]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
});
