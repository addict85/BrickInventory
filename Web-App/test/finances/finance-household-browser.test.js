/**
 * The finances in real Chrome, in the household with a sub-account: no empty column, short terms with their explanation in the tooltip, and a
 * server error that points an administrator to the log instead of to the administrator.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle or dist rebuilt):
 *   A  the unit price column including its cells back → red: “finances without an empty column”; parts/figures
 *      again with an empty state cell → red: same place
 *   B  finance.stat.purchase_basis back to its earlier, longer text → red: “finance terms”; finance.basis.computed
 *      again with the second sentence → red: same place (390 px: 5 instead of 3 lines)
 *   C  clearerReason() without the branch for admins → red: “server error for administrators”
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

/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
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

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function financeColumns(_t, a) {
  const { b } = a;
  await go(a, '#/finanzen', `!!document.querySelector('#fin-tbl [data-fin-kind="parts"] tbody tr')`, 'Finanzen');
  const m =
    await b.evaluate(`(() => { const visible = z => { const k = z.cloneNode(true); k.querySelectorAll('.vh').forEach(v => v.remove());
      return k.textContent.trim() || (k.querySelector('img, svg') ? 'Bild' : ''); };
    const empty = [...document.querySelectorAll('#fin-tbl [data-fin-kind] table')].flatMap(t => {
      const head = [...t.querySelectorAll('thead th')].map(k => k.textContent.trim());
      const lines = [...t.querySelectorAll('tbody tr')];
      return head.filter((k, i) => lines.length && lines.every(z => !visible(z.children[i] || z))).map(k => t.getAttribute('aria-label') + ': ' + (k || '(ohne Kopf)'));
    });
    const teil = [...document.querySelectorAll('[data-fin-kind="parts"] tbody tr')].find(z => /250/.test(z.textContent) && /0,12/.test(z.textContent));
    return { empty, headers: [...document.querySelectorAll('[data-fin-kind="sets"] thead th')].map(k => k.textContent.trim()),
      teil: teil && [...teil.children].map(visible).filter(x => /0,12/.test(x)) }; })()`);
  assert.ok(!m.headers.includes('Stückpreis'), `column „Stückpreis“ is still there: ${m.headers.join(' | ')}`);
  assert.deepEqual(m.empty, [], 'column without a value');
  assert.ok(m.teil, 'test data: part at 0.12 € per piece');
  assert.equal(m.teil.length, 1, `unit price twice: ${JSON.stringify(m.teil)}`);
  assert.match(m.teil[0], /^30,00\s€\s*je 0,12\s€$/);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function financeTerms(_t, a) {
  const { b } = a;
  const lines = `(z => Math.round(z.getBoundingClientRect().height / parseFloat(getComputedStyle(z).lineHeight)))(document.querySelector('#fin-basis > span'))`;
  await size(b, 390, true);
  try {
    await go(a, '#/finanzen', `!document.getElementById('fin-basis').hidden`, 'Finanzen');
    const phone = await b.evaluate(lines);
    assert.ok(phone <= 3, `explanation row on the phone over ${phone} lines`);
  } finally {
    await size(b, 1280, false);
  }
  await go(a, '#/finanzen', `!document.getElementById('fin-basis').hidden`, 'Finanzen');
  const m =
    await b.evaluate(`({ title: ${text('#fin-cost-basis-title')}, help: document.getElementById('fin-cost-basis-title').title,
    paid: ${text('#fin-paid')}, lines: ${lines}, basis: ${text('#fin-basis')} })`);
  assert.equal(m.title, 'Bezahlt für bewertete Teile');
  assert.match(m.help, /Kauf- und Marktpreis/, 'explanation in the tooltip is missing');
  assert.match(m.paid, /^[\d.]+,\d\d €$/, 'paid in total in its own card');
  assert.ok(m.lines <= 1, `explanation row over ${m.lines} lines: ${m.basis}`);
}

/** Reloads the page: the error should come on the first load, not over an old state.
 * @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function serverErrorAdmin(_t, a) {
  const { b, until } = a;
  const { identifier } = await b.tab('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__echt = window.fetch;
      window.fetch = (u, o) => /finance\\/valuation/.test(String(u))
        ? Promise.resolve(new Response(JSON.stringify({ success: false, error: 'Interner Fehler' }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }))
        : window.__echt(u, o);`,
  });
  try {
    await b.evaluate(`location.hash = '#/finanzen'; window.__alt = true; location.reload(); true`);
    await until(`!window.__alt && !!document.querySelector('.tab.active .error-state')`, 'Error', 300);
    const m = await b.evaluate(text('.tab.active .error-state'));
    assert.match(m, /Hintergrundarbeiten → «Protokoll anzeigen»/, m);
    assert.doesNotMatch(m, /hilft der Administrator/, 'admin is referred to themselves');
  } finally {
    await b.tab('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await b.evaluate(`location.reload(); true`);
    await until(`!!document.querySelector('#gallery .sc, .tab.active')`, 'neu geladen', 300);
    await a.settle();
  }
}

test('finances in the household', { concurrency: 1, timeout: 900_000 }, async t => {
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
  const checks = [
    ['finances without an empty column', financeColumns],
    ['finance terms', financeTerms],
    // Reloads the page.
    ['server error for administrators', serverErrorAdmin],
  ];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
});
