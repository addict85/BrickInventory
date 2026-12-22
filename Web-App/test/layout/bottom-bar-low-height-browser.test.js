/**
 * The bottom bar at low height (200 % zoom) shows the names of its entries up to 601 px width, in real
 * Chrome.
 *
 * Counter-checks (measured 15.11.2026, each alone, bundle rebuilt):
 *   A  the rule for 601–640 px removed (names hidden only up to 640 px again) → red: “bottom bar at low
 *      height …” (640 × 450)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {number | boolean} width @param {number} height @param {boolean | number} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

test('bottom bar', { concurrency: 1, timeout: 420_000 }, async t => {
  const app = await startApp(t, {
    name: `r27_${process.pid}`,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      // A used copy beside each new one: a set only in new condition shows no badge, the
      // baseline and contrast checks need a visible one in every row.
      await db.run(`INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, created_at)
        SELECT user_id, set_number, 1, purchase_price, 'U', created_at FROM set_acquisitions WHERE condition = 'N'`);
      // An image delivered by the own server: only with an image is the zoom button usable.
      await db.run(`UPDATE set_catalog SET image_local = '/favicon.svg' WHERE set_number = '10294-1'`);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, settle } = app;
  /** @param {string} hash */
  const closed = async hash => {
    await b.evaluate(`location.hash = ${JSON.stringify(hash)}; scrollTo(0, 0); true`);
    await settle();
  };

  await t.test('bottom bar at low height: names up to 601 px', async () => {
    const BAR = `(() => { const tabs = [...document.querySelectorAll('nav .ntab')].filter(x => x.checkVisibility());
      return { n: tabs.length, pageWider: document.documentElement.scrollWidth > innerWidth,
        names: tabs.map(x => { const t = x.getBoundingClientRect(), l = x.querySelector('.tab-label').getBoundingClientRect();
          return { breit: l.width > 20, inner: l.left >= t.left - 0.5 && l.right <= t.right + 0.5 }; }) }; })()`;
    await closed('#/sammlung');
    for (const [width, height, names] of /** @type {[number, number, boolean][]} */ ([
      [640, 450, true],
      [610, 450, true],
      [600, 450, false],
      [390, 844, true],
      [320, 700, true],
    ])) {
      await size(b, width, height, width < 600);
      await settle(300);
      const m = await b.evaluate(BAR);
      assert.equal(m.n, 5, `${width} × ${height}: Reiter`);
      assert.equal(m.pageWider, false, `${width} × ${height}: page wider than the window`);
      for (const x of m.names) {
        assert.equal(x.breit, names, `${width} × ${height}: names ${names ? 'missing' : 'present'}`);
        if (names) assert.ok(x.inner, `${width} × ${height}: name sticks out of the tab`);
      }
    }
  });
});
