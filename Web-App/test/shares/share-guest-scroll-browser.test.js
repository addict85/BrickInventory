/**
 * A guest scrolls the shared collection as the owner scrolls the app: the list grows by itself at its end
 * (no "load more" button), page after page, and the page moves with the wheel, with the app's own scroll
 * bar at the right edge to drag, and with a finger on a phone.
 *
 * Counter-checks (measured 15.12.2026, each alone, bundle rebuilt, then reverted):
 *   A  in public/js/guest-app.js startGuestApp() without initScrollbar() → red: “on a desktop, wheel and
 *      the app's scroll bar move the page” (no bar to drag)
 *   B  in public/js/views/gallery/collection.js bindGallerySentinel() not called → red: “the list grows
 *      at its end …” (only the first 60 sets)
 *   C  in public/share.css `html{overflow:hidden}` → red: “on a desktop …” (the wheel leaves scrollY at 0)
 *      and “on a phone, a finger moves the page”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet } = require('../helpers/inventory');
const { asGuest } = require('../helpers/guest');

/** More than two pages of 60: the end of the list must load page 2 and page 3. */
const SETS = 125;
const TILES = `document.querySelectorAll('#gallery .sc').length`;

test('the guest page scrolls', { concurrency: 1, timeout: 300_000 }, async t => {
  let owner = 0;
  const app = await startApp(t, {
    name: `f3s_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      for (let i = 0; i < SETS; i++) {
        const nr = `f3s${process.pid}-${i}`;
        await catalogSet(db, nr, { name: `Set ${i}`, year: 2020, theme: 'Probe', pieces: 10 });
        await holdsSet(db, uid, nr, 1);
      }
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, sleep, db } = app;
  /** A guest without the owner's session: link, code, the first page of the set grid. */
  const guest = async () => {
    await asGuest(app, owner, { views: ['sets'], ready: `${TILES} >= 60` });
    await settle();
  };
  const scrollY = () => b.evaluate('Math.round(scrollY)');
  const top = async () => {
    await b.evaluate('scrollTo(0, 0); true');
    await until('scrollY === 0', 'back at the top');
  };

  await t.test('the list grows at its end, page after page, without a button', async () => {
    /** @type {number[]} */
    const pages = [];
    b.listener.push(d => {
      const url = d.method === 'Network.requestWillBeSent' ? d.params.request.url : '';
      const page = /\/api\/v2\/share\/sets\?.*\bpage=(\d+)/.exec(url)?.[1];
      if (page) pages.push(Number(page));
    });
    await guest();
    assert.equal(await b.evaluate(`document.getElementById('share-more')`), null, 'a "load more" button');
    for (let i = 0; i < 20 && (await b.evaluate(TILES)) < SETS; i++) {
      await b.evaluate('scrollTo(0, document.documentElement.scrollHeight); true');
      await sleep(400);
    }
    await until(`${TILES} === ${SETS}`, 'all sets');
    assert.ok(pages.includes(2) && pages.includes(3), `pages loaded: ${pages}`);
    // textContent, not innerText: cards off screen carry content-visibility: auto and drop out of the rendered text.
    assert.match(await b.evaluate(`document.getElementById('gallery').textContent`), new RegExp(`Set ${SETS - 1}\\b`));
  });

  await t.test("on a desktop, wheel and the app's scroll bar move the page", async () => {
    // The installation of the report runs the Brick theme (blue header tile).
    await db.run(`INSERT INTO global_settings (key, value) VALUES ('app_theme', 'brick')
                  ON CONFLICT (key) DO UPDATE SET value = 'brick'`);
    await guest().finally(() => db.run(`DELETE FROM global_settings WHERE key = 'app_theme'`));
    assert.equal(await b.evaluate('document.documentElement.dataset.theme'), 'brick');
    await top();
    await b.tab('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 500, deltaX: 0, deltaY: 600 });
    await sleep(500);
    assert.ok((await scrollY()) > 0, 'the wheel moves the page');

    await top();
    await until(`!!document.getElementById('app-scrollbar-thumb')?.checkVisibility()`, "the app's scroll bar");
    const g =
      await b.evaluate(`(() => { const r = document.getElementById('app-scrollbar-thumb').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    /** @param {string} type @param {number} y */
    const mouse = (type, y) =>
      b.tab('Input.dispatchMouseEvent', {
        type,
        x: g.x,
        y,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
      });
    await mouse('mouseMoved', g.y);
    await mouse('mousePressed', g.y);
    await mouse('mouseMoved', g.y + 150);
    await mouse('mouseReleased', g.y + 150);
    await until('scrollY > 0', 'dragging the scroll bar moves the page');
  });

  await t.test('on a phone, a finger moves the page', async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await b.tab('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    try {
      await guest();
      await top();
      await b.tab('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 700 }] });
      for (let y = 680; y >= 300; y -= 20)
        await b.tab('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y }] });
      await b.tab('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(300);
      assert.ok((await scrollY()) > 0, 'the swipe moves the page');
    } finally {
      await b.tab('Emulation.setTouchEmulationEnabled', { enabled: false });
      await b.tab('Emulation.clearDeviceMetricsOverride');
    }
  });
});
