/**
 * A guest sees the collection as the owner sees the app, only to read: the owner's own bar, tiles and
 * dialogs (same elements, same computed look), the set dialog with its figures and the zoom, the part
 * dialog with its sets, nothing that writes, no view the share lacks (403 behind it), no purchase price
 * without the owner's leave, the phone's bottom bar, and a language change that keeps the view and its
 * search.
 *
 * Counter-checks (measured 15.12.2026, each alone, bundle rebuilt, then reverted):
 *   A  in public/js/guest-app.js startGuestApp() without markShared() → red: “the guest sees the app's
 *      bar and tiles” (Finanzen and Merkliste in the bar)
 *   B  in public/js/components/set-cards.js gridCard() with the delete corner for a guest too → red: “no
 *      control writes” (.delbtn in the grid)
 *   C  in public/js/views/gallery/set-detail-parts.js the purchase price rows without guestSeesPrices() → red:
 *      “purchase prices only with the owner's leave” (Kaufpreis in the dialog)
 *   D  in views/share.html without mobile.css → red: “on a phone, the app's bottom bar” (the bar stays
 *      at the top)
 *   E  in public/js/generic/router.js showView() without the guest's redirect → red: “a view the share
 *      lacks …” (the address opens Finanzen)
 *   F  (16.12.2026) in public/js/views/gallery/set-detail.js the entry date row behind guestSeesPrices() →
 *      red: “a tile opens the set dialog …” (no “Hinzugefügt am” without purchase prices)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet, holdsPart } = require('../helpers/inventory');
const { asGuest } = require('../helpers/guest');

const ROOT = path.join(__dirname, '..', '..');
/** @param {number} n */
const TILES = n => `document.querySelectorAll('#gallery .sc').length === ${n}`;
/** The bar's entries a user can see, with the one marked as the page. */
const BAR = `[...document.querySelectorAll('nav .ntab')].filter(a => a.checkVisibility())
  .map(a => [a.textContent.trim(), a.getAttribute('aria-current')])`;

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
      // The entry date is no purchase date: the guest sees it without purchase prices, as the owner does.
      await db.run('UPDATE sets SET added_at = $3 WHERE user_id = $1 AND set_number = $2', [
        uid,
        nr,
        '2025-02-03T09:00:00Z',
      ]);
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
  const { b, until, settle } = app;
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
  await until(TILES(2), 'owner tiles');
  const ownerLook = await look();
  /** @param {string[]} views @param {boolean} prices */
  const guest = (views, prices) => asGuest(app, owner, { views, prices, ready: TILES(2) }).then(() => settle());
  /** Opens the tile of `name` and waits for the dialog's figures.
   * @param {string} name
   */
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
    await guest(['sets', 'parts'], false);
    assert.deepEqual(await look(), ownerLook);
    assert.deepEqual(await b.evaluate(BAR), [['Sammlung', 'page']]);
    assert.deepEqual(
      await b.evaluate(
        `[...document.querySelectorAll('#tab-gallery .collection-choice button')].filter(x => x.checkVisibility()).map(x => x.textContent.trim())`,
      ),
      ['Sets', 'Teile'],
    );
    assert.equal(await b.evaluate(`document.getElementById('bstat-minifigs').checkVisibility()`), false);
  });

  await t.test('a tile opens the set dialog with its figures and the zoom; a part shows its sets', async () => {
    await openSet('Leuchtturm');
    const det = await b.evaluate(`document.getElementById('m-det').innerText`);
    assert.match(det, /Jahr\s+2021/);
    assert.match(det, /Thema\s+Ideas/);
    assert.match(det, /Teile laut Katalog\s+2.000/);
    assert.match(det, /Hinzugefügt am\s+\S*\s*03\.02\.2025/);
    await b.evaluate(`document.querySelector('#set-modal .zoom-button').click(); true`);
    await until(`document.getElementById('img-lightbox').classList.contains('open')`, 'zoom');
    assert.match(
      await b.evaluate(`document.getElementById('lightbox-img').getAttribute('src')`),
      new RegExp(`/images/sets/${nr}`),
    );
    await b.evaluate(`document.querySelector('#img-lightbox [data-dialog-close]').click();
      document.querySelector('#set-modal [data-dialog-close]').click(); location.hash = '#/teile'; true`);
    await until(`document.querySelectorAll('#parts-main .part-card').length === 1`, 'part tile');
    await b.evaluate(`document.querySelector('#parts-main .part-card').click(); true`);
    await until(
      `document.getElementById('setitem-modal').classList.contains('open') && document.getElementById('setitem-body').innerText.includes('Leuchtturm')`,
      'part dialog',
    );
    assert.match(await b.evaluate(`document.getElementById('setitem-body').innerText`), /×6/);
    // The part's image zooms like the set's, in the same lightbox.
    await until(`!document.getElementById('setitem-img').hidden`, 'part image');
    await b.evaluate(`document.getElementById('setitem-img').click(); true`);
    await until(`document.getElementById('img-lightbox').classList.contains('open')`, 'part zoom');
    assert.match(
      await b.evaluate(`document.getElementById('lightbox-img').getAttribute('src')`),
      new RegExp(`/images/sets/${nr}`),
    );
    await b.evaluate(`document.querySelector('#img-lightbox [data-dialog-close]').click(); true`);
    await b.evaluate(
      `document.querySelector('#setitem-modal [data-dialog-close]').click(); location.hash = '#/sammlung'; true`,
    );
    await until(TILES(2), 'back to sets');
  });

  await t.test('no control writes', async () => {
    const found = await b.evaluate(`({
      corners: document.querySelectorAll('#gallery .delbtn').length,
      shown: [...document.querySelectorAll('.delbtn, [data-writing], .capture-bar, .import-menu, #mk-box')]
        .filter(e => e.checkVisibility()).map(e => e.outerHTML.slice(0, 80)),
    })`);
    assert.deepEqual(found, { corners: 0, shown: [] });
  });

  await t.test('a view the share lacks is not in the bar and answers 403', async () => {
    await b.evaluate(`location.hash = '#/finanzen'; true`);
    await settle();
    assert.equal(await b.evaluate(`document.querySelector('.tab.active')?.id`), 'tab-gallery');
    assert.equal(await b.evaluate(`document.getElementById('tab-finance').checkVisibility()`), false);
    const r = await b.evaluate(`fetch('/api/v2/share/finances').then(async r => [r.status, (await r.json()).code])`);
    assert.deepEqual(r, [403, 'share_view_not_allowed']);
  });

  await t.test("purchase prices only with the owner's leave", async () => {
    await openSet('Leuchtturm');
    assert.doesNotMatch(await b.evaluate(`document.getElementById('set-modal').innerText`), /Kaufpreis|49,50/);
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
    await guest(['sets', 'finances'], true);
    await openSet('Leuchtturm');
    assert.match(await b.evaluate(`document.getElementById('m-det').innerText`), /Kaufpreis[\s\S]*49,50/);
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
  });

  await t.test('a language change keeps the view and its search', async () => {
    await b.evaluate(`(() => { const s = document.getElementById('gs'); s.value = 'Leucht';
      s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await until(TILES(1), 'search applied');
    await b.evaluate(`(() => { const l = document.getElementById('share-lang'); l.value = 'en';
      l.dispatchEvent(new Event('change')); return true; })()`);
    await until(`document.querySelector('nav .ntab')?.textContent.trim() === 'Collection'`, 'English');
    assert.equal(await b.evaluate(`document.getElementById('gs').value`), 'Leucht');
    assert.equal(await b.evaluate(`document.querySelectorAll('#gallery .sc').length`), 1);
    await b.evaluate(`(() => { const l = document.getElementById('share-lang'); l.value = 'de';
      l.dispatchEvent(new Event('change')); return true; })()`);
    await until(`document.querySelector('nav .ntab')?.textContent.trim() === 'Sammlung'`, 'German again');
  });

  await t.test("on a phone, the app's bottom bar", async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    try {
      await b.tab('Page.reload');
      await until(TILES(2), 'tiles on the phone');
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
      const shown = () => b.evaluate(`['gtheme', 'gsort'].map(id => document.getElementById(id).checkVisibility())`);
      assert.deepEqual(await shown(), [false, false], 'folded away on the phone');
      await b.evaluate(`document.querySelector('#tab-gallery .filter-button').click(); true`);
      assert.deepEqual(await shown(), [true, true], 'the filter button unfolds them');
    } finally {
      await b.tab('Emulation.clearDeviceMetricsOverride');
    }
  });
});
