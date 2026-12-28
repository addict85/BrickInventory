/**
 * The collection in real Chrome, in the household with a sub-account: the quantity field stops at one copy, the table view shows purchase price,
 * market value and trend, and the page title follows the open set detail.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle or dist rebuilt):
 *   A  mQtyDec() without `if (n <= 1) return` → red: ““−” at one copy” (field shows 0); setQuantitiesField()
 *      without aria-disabled → red: same place (not locked)
 *   B  tableRow() (components/sets-table.js) without [data-tab-value-for] → red: “table view with purchase price and market value”
 *      (market value „—“)
 *   C  (17.12.2026) pnlCell() (components/sets-table.js) always „—“ → red: “table view with purchase price and
 *      market value” (trend in its own column)
 *   D  (measured) navigation.js without observing the set detail once it is mounted (templateMounted
 *      'set-modal') → red: “page title in the set detail” (the observer watched the placeholder)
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
async function minusAtOne(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="10300-1"]')`, 'Sammlung');
  await b.evaluate(`document.querySelector('#gallery .sc[data-arg="10300-1"]').click(); true`);
  await until(`document.getElementById('m-qty')?.value === '1' && !!document.getElementById('m-qty-dec')`, 'Detail');
  const writing = () =>
    b.eventList.filter(
      e =>
        e.method === 'Network.requestWillBeSent' &&
        e.params.request.method !== 'GET' &&
        /\/api\/v2\/sets\/10300-1/.test(e.params.request.url),
    ).length;
  const state = () =>
    b.evaluate(`(() => { const k = document.getElementById('m-qty-dec');
      return { wert: document.getElementById('m-qty').value, locked: k.getAttribute('aria-disabled'), title: k.title,
        description: document.getElementById(k.getAttribute('aria-describedby') || '-')?.textContent || '' }; })()`);
  const prior = writing();
  const m = await state();
  assert.equal(m.locked, 'true', `„−“ not disabled with one copy: ${JSON.stringify(m)}`);
  assert.equal(m.title, 'Zum Entfernen: «Weitere Aktionen» → «Löschen»');
  assert.equal(m.description, m.title, 'screen readers do not hear the hint');
  await b.evaluate(`document.getElementById('m-qty-dec').click(); true`);
  await a.sleep(700);
  assert.deepEqual([(await state()).wert, writing() - prior], ['1', 0], '„−“ at 1 did something');
  await b.evaluate(`document.querySelector('[data-click="mQtyInc"]').click(); true`);
  await until(`document.getElementById('m-qty-dec').getAttribute('aria-disabled') === 'false'`, '„−“ frei bei 2');
  assert.equal((await state()).title, '', 'hint stays at 2');
  await until(`document.querySelector('#m-quantity .field-status')?.textContent.trim() !== ''`, 'saved');
  await a.settle();
  await b.evaluate(`document.getElementById('m-qty-dec').click(); true`);
  await until(`document.getElementById('m-qty-dec').getAttribute('aria-disabled') === 'true'`, 'zurück auf 1');
  // Saving happens 400 ms later; closed before that, the 2 would remain.
  await a.sleep(700);
  await a.settle();
  await b.evaluate(CLOSE);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function tableView(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await b.evaluate(`document.getElementById('vl').click(); true`);
  // Back to the tiles even when red: the later checks click tiles.
  try {
    await until(`!!document.querySelector('#gallery table')`, 'Tabelle');
    // Re-sorted, the list reloads: the table stands there before the prices, the market value comes afterwards.
    await b.evaluate(`document.querySelector('#gallery thead [data-click="sortSets"][data-arg="num"]').click(); true`);
    // Wait for the market value itself: a later redraw briefly resets it to „—“.
    await a.settle();
    await until(
      `(() => { const head = [...document.querySelectorAll('#gallery thead th')].map(k => k.textContent.trim());
        const z = document.querySelector('#gallery tr[data-arg="75192-1"]')?.children[head.indexOf('Marktwert')];
        return /€/.test(z?.textContent || ''); })()`,
      'Marktwert in der Tabelle',
    );
    const m =
      await b.evaluate(`(() => { const head = [...document.querySelectorAll('#gallery thead th')].map(k => k.textContent.trim());
      const cell = (nr, k) => { const z = document.querySelector('#gallery tr[data-arg="' + nr + '"]').children[head.indexOf(k)].cloneNode(true);
        z.querySelectorAll('.vh').forEach(v => v.remove()); return z.textContent.replace(/\\s+/g, ' ').trim(); };
      return { head, untertitel: ${text('#tab-gallery .ptitle-sub')},
        falcon: [cell('75192-1', 'Kaufpreis'), cell('75192-1', 'Marktwert'), cell('75192-1', 'Gewinn / Verlust')],
        geschenk: cell('10300-1', 'Kaufpreis') }; })()`);
    assert.match(
      m.untertitel,
      /Kaufpreis und Marktwert|Kaufpreis, Marktwert/,
      'Testdaten: Untertitel verspricht beides',
    );
    for (const k of ['Kaufpreis', 'Marktwert', 'Gewinn / Verlust'])
      assert.ok(m.head.includes(k), `column ${k} missing: ${m.head.join(' | ')}`);
    assert.match(m.falcon[0], /^650,00\s€$/);
    assert.match(m.falcon[1], /^801,50\s€$/, `market value: ${m.falcon[1]}`);
    assert.match(m.falcon[2], /^\+23,3\s%$/, `trend in its own column: ${m.falcon[2]}`);
    assert.equal(m.geschenk, 'Geschenk');
  } finally {
    await b.evaluate(`document.getElementById('vg').click(); true`);
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function pageTitle(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="10300-1"]')`, 'Sammlung');
  const prior = await b.evaluate('document.title');
  await b.evaluate(`document.querySelector('#gallery .sc[data-arg="10300-1"]').click(); true`);
  await until(`document.title === 'Back to the Future Time Machine – BrickInventory'`, 'Titel mit Setnamen', 50);
  await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
  await until(`document.title === ${JSON.stringify(prior)}`, `Titel nach dem Schliessen: ${prior}`, 50);
}

test('collection views in the household', { concurrency: 1, timeout: 900_000 }, async t => {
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
    ['“−” at one copy', minusAtOne],
    ['table view with purchase price and market value', tableView],
    ['page title in the set detail', pageTitle],
  ];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
});
