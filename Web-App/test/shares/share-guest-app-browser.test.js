/**
 * A guest sees the collection as the owner sees the app, only to read: the app's stylesheet, bar and
 * set tile (same classes, same computed look as the owner's), the set dialog with its figures and the
 * zoom, the part dialog with its sets, nothing that writes, no view the share lacks (403 behind it),
 * no purchase price without the owner's leave, the phone's bottom bar, and a language change that keeps
 * the view and its search.
 *
 * Counter-checks (measured 13.12.2026, each alone, then reverted):
 *   A  in public/js/views/guest/guest.js listMarkup() the sets without the `#gallery` wrapper → red:
 *      “the guest sees the app's bar and tiles” (the tile's computed look differs from the owner's)
 *   B  in public/js/views/guest/guest-dialogs.js registerActions() without openModal → red: “a tile
 *      opens the set dialog …” (no dialog opens)
 *   C  in guest.js readOnlyCard() replaced by gridCard() → red: “no control writes” (the delete corner
 *      .delbtn with data-click="delSetStop")
 *   D  in guest.js tabsMarkup() over all VIEWS instead of the shared ones → red: “a view the share
 *      lacks …” (Finanzen in the bar)
 *   E  in src/shares/views.ts guestSet() returning the purchase price regardless of the toggle → red:
 *      “purchase prices only with the owner's leave” (Kaufpreis in the dialog)
 *   F  in public/share.html without mobile.css → red: “on a phone, the app's bottom bar” (the bar
 *      stays at the top)
 *   G  in public/js/share-main.js the language change without relabel() → red: “a language change
 *      keeps …” (the bar still German)
 *   H  (14.12.2026) in guest.js viewHead() without filterButton() → red: “on a phone …” (no button,
 *      theme and sorting stay out of reach)
 *   I  (14.12.2026) in public/share.html #setitem-img without data-click="openImageLightboxFromEl" → red:
 *      “a tile opens the set dialog …” (the part's image opens no zoom)
 *   J  in guest-dialogs.js openSetItemDetail() leaving the part's image hidden → red: the same test
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet, holdsPart } = require('../helpers/inventory');

const ROOT = path.join(__dirname, '..', '..');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const CODE = '35792468';
/** What a guest page may trigger: open and close dialogs, zoom an image, unfold the filters, read a PDF. */
const READING = new Set([
  'openPdfViewerLink',
  'closePdfViewer',
  'printPdfViewer',
  'pdfZoomIn',
  'pdfZoomOut',
  'pdfZoomReset',
  'openModal',
  'openSetItemDetail',
  'openGuestWanted',
  'openGuestSet',
  'closeGuestDialog',
  'openImageLightboxFromEl',
  'closeImageLightbox',
  'lightboxBackdrop',
  'toggleFilter',
]);

test('the guest page is the app, read-only', { concurrency: 1, timeout: 300_000 }, async t => {
  const nr = `f3a-${process.pid}-1`;
  const dir = path.join(ROOT, 'data', 'images', 'sets');
  t.after(() => fs.rmSync(path.join(dir, `${nr}.jpg`), { force: true }));
  const sharp = require(path.join(ROOT, 'node_modules', 'sharp'));
  let owner = 0;
  const app = await startApp(t, {
    name: `f3a_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      fs.mkdirSync(dir, { recursive: true });
      await sharp({ create: { width: 40, height: 30, channels: 3, background: '#00a000' } })
        .jpeg()
        .toFile(path.join(dir, `${nr}.jpg`));
      await catalogSet(db, nr, {
        name: 'Leuchtturm',
        year: 2021,
        theme: 'Ideas',
        pieces: 2000,
        image_local: `/images/sets/${nr}.jpg`,
      });
      await holdsSet(db, uid, nr, 1, { price: 49.5 });
      await catalogSet(db, '75012-1', { name: 'Zweites Set', year: 2019, theme: 'City', pieces: 300 });
      await holdsSet(db, uid, '75012-1', 2);
      // The part shows an image of the server, so its dialog has something to zoom.
      await db.run(
        `INSERT INTO part_color_catalog (part_number, color_id, image_url) VALUES ('3001f3', 0, $1)
         ON CONFLICT DO NOTHING`,
        [`/images/sets/${nr}.jpg`],
      );
      await holdsPart(db, uid, '3001f3', { quantity: 6, setNumber: nr });
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, port, db } = app;
  const origin = `http://127.0.0.1:${port}`;
  // A German browser: the guest page follows the browser's language.
  await b.tab('Emulation.setUserAgentOverride', { userAgent: '', acceptLanguage: 'de-DE' });

  /** The look of the first set tile and of the bar, as getComputedStyle reports it. */
  const look = () =>
    b.evaluate(`(() => {
      const c = getComputedStyle(document.querySelector('#gallery .sc'));
      const i = getComputedStyle(document.querySelector('#gallery .sc .sci'));
      const n = getComputedStyle(document.querySelector('nav .ntab'));
      return { radius: c.borderTopLeftRadius, border: c.borderTopWidth, background: c.backgroundColor,
        shadow: c.boxShadow, display: c.display, image: i.aspectRatio, tab: n.fontWeight + ' ' + n.fontSize };
    })()`);
  await until(`document.querySelectorAll('#gallery .sc').length === 2`, 'owner tiles');
  const ownerLook = await look();

  const visible = id => `!!document.getElementById('${id}')?.offsetParent`;
  /** A share of `views`, opened in a browser without the owner's session. */
  const asGuest = async (views, prices) => {
    await b.tab('Page.navigate', { url: 'about:blank' });
    await until(`location.href === 'about:blank'`, 'blank page');
    await b.tab('Network.clearBrowserCookies');
    await b.tab('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
    const token = crypto.randomBytes(32).toString('base64url');
    const { id } = await db.get(
      `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, show_purchase_prices, token_hash)
       VALUES ($1, 'gast@example.org', 'Oma', 'Lukas', $2, $3, $4) RETURNING id`,
      [owner, views, prices, sha(token)],
    );
    await b.tab('Page.navigate', { url: `${origin}/share#t=${token}` });
    await until(visible('share-request'), 'landing');
    await b.evaluate(`document.getElementById('share-request').click(); true`);
    await until(visible('share-code'), 'code field');
    await db.run('UPDATE share_codes SET code_hash = $2 WHERE share_id = $1', [id, sha(`${id}:${CODE}`)]);
    await b.evaluate(`document.getElementById('share-code').value = '${CODE}';
      document.getElementById('share-confirm').click(); true`);
    await until(`document.querySelectorAll('#gallery .sc').length === 2`, 'guest tiles');
    await settle();
  };
  /** Opens the tile of `name` and waits for the dialog's figures. */
  const openSet = async name => {
    await b.evaluate(
      `[...document.querySelectorAll('#gallery .sc')].find(c => c.textContent.includes(${JSON.stringify(name)})).click(); true`,
    );
    await until(
      `document.getElementById('set-modal').classList.contains('open') && document.getElementById('m-tit').textContent === ${JSON.stringify(name)} && !!document.querySelector('#m-det dl')`,
      'set dialog',
    );
  };

  await t.test("the guest sees the app's bar and tiles", async () => {
    await asGuest(['sets', 'parts'], false);
    assert.deepEqual(await look(), ownerLook);
    assert.deepEqual(
      await b.evaluate(
        `[...document.querySelectorAll('nav .ntab')].map(a => [a.textContent.trim(), a.getAttribute('aria-current')])`,
      ),
      [
        ['Sets', 'page'],
        ['Teile', null],
      ],
    );
    assert.equal(await b.evaluate(`document.getElementById('share-title').textContent`), 'Sammlung von Lukas');
    assert.match(await b.evaluate(`document.getElementById('share-status').textContent`), /^2 von 2$/);
  });

  await t.test('a tile opens the set dialog with its figures and the zoom; a part shows its sets', async () => {
    await openSet('Leuchtturm');
    const det = await b.evaluate(`document.getElementById('m-det').innerText`);
    assert.match(det, /Jahr\s+2021/);
    assert.match(det, /Thema\s+Ideas/);
    assert.match(det, /Teile laut Katalog\s+2000/);
    await b.evaluate(`document.querySelector('#set-modal .zoom-button').click(); true`);
    await until(`document.getElementById('img-lightbox').classList.contains('open')`, 'zoom');
    assert.match(
      await b.evaluate(`document.getElementById('lightbox-img').getAttribute('src')`),
      new RegExp(`/images/sets/${nr}`),
    );
    await b.evaluate(`document.querySelector('#img-lightbox [data-dialog-close]').click();
      document.querySelector('#set-modal [data-dialog-close]').click(); location.hash = '#/parts'; true`);
    await until(`document.querySelectorAll('.part-card').length === 1`, 'part tile');
    await b.evaluate(`document.querySelector('.part-card').click(); true`);
    await until(
      `document.getElementById('setitem-modal').classList.contains('open') && document.getElementById('setitem-body').innerText.includes('Leuchtturm')`,
      'part dialog',
    );
    assert.match(await b.evaluate(`document.getElementById('setitem-body').innerText`), /Anzahl\s+×6/);
    // The part's image zooms like the set's, in the same lightbox.
    await until(`!document.getElementById('setitem-img').hidden`, 'part image');
    await b.evaluate(`document.getElementById('setitem-img').click(); true`);
    await until(`document.getElementById('img-lightbox').classList.contains('open')`, 'part zoom', 50).catch(() => {});
    assert.ok(await b.evaluate(`document.getElementById('img-lightbox').classList.contains('open')`), 'no part zoom');
    assert.match(
      await b.evaluate(`document.getElementById('lightbox-img').getAttribute('src')`),
      new RegExp(`/images/sets/${nr}`),
    );
    await b.evaluate(`document.querySelector('#img-lightbox [data-dialog-close]').click(); true`);
    await b.evaluate(
      `document.querySelector('#setitem-modal [data-dialog-close]').click(); location.hash = '#/sets'; true`,
    );
    await until(`document.querySelectorAll('#gallery .sc').length === 2`, 'back to sets');
  });

  await t.test('no control writes', async () => {
    const found = await b.evaluate(`(() => ({
      handlers: [...new Set([...document.querySelectorAll('[data-click]')].map(e => e.dataset.click))],
      writing: document.querySelectorAll('.delbtn, [data-writing], .capture-bar, .import-menu, [data-change]').length,
      fields: [...document.querySelectorAll('input, select, textarea')].filter(e => !e.closest('[hidden]')).map(e => e.id),
    }))()`);
    assert.ok(found.handlers.length > 2, `handlers: ${JSON.stringify(found.handlers)}`);
    for (const h of found.handlers) assert.ok(READING.has(h), `a writing handler: ${JSON.stringify(found.handlers)}`);
    assert.equal(found.writing, 0, 'writing controls');
    assert.deepEqual(found.fields.sort(), ['guest-search', 'guest-sort', 'guest-theme', 'share-lang']);
  });

  await t.test('a view the share lacks is not in the bar and answers 403', async () => {
    const tabs = await b.evaluate(`[...document.querySelectorAll('nav .ntab')].map(a => a.dataset.view)`);
    assert.ok(!tabs.includes('finances'), `bar: ${tabs}`);
    await b.evaluate(`location.hash = '#/finances'; true`);
    await settle();
    assert.equal(await b.evaluate(`document.querySelector('nav .ntab[aria-current]').dataset.view`), 'sets');
    const r = await b.evaluate(`fetch('/api/v2/share/finances').then(async r => [r.status, (await r.json()).code])`);
    assert.deepEqual(r, [403, 'share_view_not_allowed']);
  });

  await t.test("purchase prices only with the owner's leave", async () => {
    await openSet('Leuchtturm');
    assert.doesNotMatch(await b.evaluate(`document.getElementById('set-modal').innerText`), /Kaufpreis|49,50/);
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
    await asGuest(['sets'], true);
    await openSet('Leuchtturm');
    assert.match(await b.evaluate(`document.getElementById('m-det').innerText`), /Kaufpreis\s+49,50/);
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
  });

  await t.test('a language change keeps the view and its search', async () => {
    await b.evaluate(`(() => { const s = document.getElementById('guest-search'); s.value = 'Leucht';
      s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await until(`document.querySelectorAll('#gallery .sc').length === 1`, 'search applied');
    await b.evaluate(`(() => { const l = document.getElementById('share-lang'); l.value = 'en';
      l.dispatchEvent(new Event('change')); return true; })()`);
    await until(
      `document.querySelector('nav .ntab')?.textContent.trim() === 'Sets' && document.getElementById('share-title').textContent === "Lukas's collection"`,
      'English',
    );
    assert.equal(await b.evaluate(`document.getElementById('guest-search').value`), 'Leucht');
    assert.equal(await b.evaluate(`document.querySelectorAll('#gallery .sc').length`), 1);
    await b.evaluate(`(() => { const l = document.getElementById('share-lang'); l.value = 'de';
      l.dispatchEvent(new Event('change')); return true; })()`);
    await until(`document.getElementById('share-title').textContent === 'Sammlung von Lukas'`, 'German again');
  });

  await t.test("on a phone, the app's bottom bar", async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    try {
      await b.tab('Page.reload');
      await until(`document.querySelectorAll('#gallery .sc').length === 2`, 'tiles on the phone');
      await settle();
      const bar = await b.evaluate(`(() => { const r = document.querySelector('nav').getBoundingClientRect();
        return { position: getComputedStyle(document.querySelector('nav')).position, bottom: Math.round(r.bottom), height: innerHeight }; })()`);
      assert.equal(bar.position, 'fixed', JSON.stringify(bar));
      assert.equal(bar.bottom, bar.height, JSON.stringify(bar));
      const columns = await b.evaluate(
        `getComputedStyle(document.querySelector('#gallery .sgrid')).gridTemplateColumns.split(' ').length`,
      );
      assert.equal(columns, 2, 'two tiles side by side, as in the app');
      // mobile.css folds theme and sorting away; the app's filter button brings them back.
      const shown = () =>
        b.evaluate(`['guest-theme', 'guest-sort'].map(id => document.getElementById(id).checkVisibility())`);
      assert.deepEqual(await shown(), [false, false], 'folded away on the phone');
      await b.evaluate(`document.querySelector('#guest-head .filter-button').click(); true`);
      assert.deepEqual(await shown(), [true, true], 'the filter button unfolds them');
      assert.equal(
        await b.evaluate(`document.querySelector('#guest-head .filter-button').getAttribute('aria-expanded')`),
        'true',
      );
    } finally {
      await b.tab('Emulation.clearDeviceMetricsOverride');
    }
  });
});
