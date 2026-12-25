/**
 * The background jobs in real Chrome, in the household with a sub-account: only a running service shows a progress bar, and the number stays
 * aligned at the edge of its cell with the addition below it.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle or dist rebuilt):
 *   A  bar again for every service with total > 0 → red: “jobs and progress” (also „idle“, „done“);
 *      .mon-extra without display:block → red: same place (number 123 px left of the edge, addition next to it)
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

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function jobs(_t, a) {
  const { b } = a;
  // One service waiting with work (total > 0), one running: only the running one shows the bar.
  await b.evaluate(`window.__echt = window.fetch; window.fetch = async (u, o) => { const r = await window.__echt(u, o);
    if (!/v2\\/admin\\/jobs$/.test(String(u))) return r;
    const d = await r.clone().json(); const [x, y] = Object.keys(d.jobs);
    d.jobs[x] = { ...d.jobs[x], status: 'idle', total: 10, progress: 3 }; d.jobs[y] = { ...d.jobs[y], status: 'running', total: 10, progress: 5 };
    window.__dienste = [x, y]; return new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } }); }; true`);
  try {
    await go(
      a,
      '#/hintergrund',
      `!!window.__dienste && !!document.querySelector('.mon-services tbody tr') && !!document.querySelector('.mon-kinds .mon-extra')`,
      'Hintergrund',
    );
    const m = await b.evaluate(`(() => { const lines = [...document.querySelectorAll('.mon-services tbody tr')];
      const balken = lines.filter(z => z.querySelector('.mon-bar')).map(z => z.querySelector('.mon-state').className);
      const idle = lines.some(z => z.querySelector('.mon-bar') && z.querySelector('.mon-idle'));
      const z = [...document.querySelectorAll('.mon-kinds tbody tr')].find(r => r.querySelector('.mon-extra'));
      const td = z.querySelector('.mon-extra').closest('td'), num = td.querySelector('.mon-digit').getBoundingClientRect();
      const extra = td.querySelector('.mon-extra').getBoundingClientRect(), cell = td.getBoundingClientRect();
      return { balken, idle, right: Math.round(cell.right - parseFloat(getComputedStyle(td).paddingRight) - num.right),
        darunter: extra.top >= num.bottom - 1, text: td.textContent.replace(/\\s+/g, ' ').trim() }; })()`);
    assert.ok(m.balken.length > 0, 'test data: a running service with a bar');
    assert.ok(
      m.balken.every((/** @type {string} */ k) => /mon-running/.test(k)) && !m.idle,
      `bar not only for the running service: ${JSON.stringify(m)}`,
    );
    assert.ok(Math.abs(m.right) <= 1, `number „Offen“ not right-aligned: ${JSON.stringify(m)}`);
    assert.ok(m.darunter, `„davon … nach Fehler“ not below the number: ${JSON.stringify(m)}`);
    assert.match(m.text, /^\d+\s*davon \d+ nach Fehler$/);
  } finally {
    await b.evaluate(`window.fetch = window.__echt; true`);
  }
}

test('background jobs', { concurrency: 1, timeout: 900_000 }, async t => {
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
  const checks = [['jobs and progress', jobs]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
});
