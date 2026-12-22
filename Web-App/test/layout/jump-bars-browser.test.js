/**
 * The jump bars of account, settings and background jobs in real Chrome, light and dark, on the phone
 * and the desktop: they scroll with the page instead of lying over the text, and their titles take the
 * focus.
 *
 * Counter-checks (measured 15.11.2026, each alone, bundle rebuilt):
 *   A  (measured 10.12.2026) .account-nav back to position:sticky → red: “… px …: jump bar … scrolls with
 *      the page” for account and background jobs (“bar lies over the text”); the settings bar without
 *      position:static → red: same place
 *   B  background jobs without jump bar → red: “… px …: jump bar … scrolls with the page” (no bar); without
 *      tabindex on the titles → red: same place (focus)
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

test('jump bars', { concurrency: 1, timeout: 420_000 }, async t => {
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
  const { b, until, settle } = app;
  /** @param {string} hash */
  const closed = async hash => {
    await b.evaluate(`location.hash = ${JSON.stringify(hash)}; scrollTo(0, 0); true`);
    await settle();
  };

  // On the phone the account shows one section and is too short to scroll (account-jump-bar-browser).
  for (const [width, phone] of [
    [390, true],
    [1280, false],
  ])
    for (const dark of [false, true])
      for (const [viewName, hash, bar] of [
        ['Konto', '#/konto', '#tab-profile .account-nav'],
        ['Hintergrundarbeiten', '#/hintergrund', '#tab-monitor .account-nav'],
        ['Einstellungen', '#/verwaltung/benutzer', '#global-settings-grid > .settings-nav'],
      ].filter(([viewName]) => !(phone && viewName === 'Konto')))
        await t.test(`${width} px ${dark ? 'dark' : 'light'}: jump bar ${viewName} scrolls with the page`, async () => {
          await size(b, width, phone ? 844 : 900, phone);
          await b.tab('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }],
          });
          await closed(hash);
          await until(`!!document.querySelector(${JSON.stringify(bar)})?.checkVisibility()`, `Bar ${viewName}`);
          await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`);
          await settle(400);
          const m = await b.evaluate(`(() => {
            const nav = document.querySelector(${JSON.stringify(bar)});
            const r = nav.getBoundingClientRect();
            return {
              scrolled: scrollY,
              upper: Math.round(r.top), lower: Math.round(r.bottom),
              want: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-top')) || 0,
              position: getComputedStyle(nav).position,
              pageWider: document.documentElement.scrollWidth > innerWidth,
            };
          })()`);
          assert.ok(m.scrolled > 300, `Page too short to scroll (${m.scrolled} px)`);
          // The user's wish (10.12.2026): a bar left standing lay over the text; it scrolls away instead.
          // The settings column on the desktop is taller than the view, so its top edge is what counts.
          assert.equal(m.position, 'static', 'Bar sticks instead of scrolling with the page');
          assert.ok(m.upper < m.want - 1, `Bar lies over the text: top ${m.upper} px, main bars end at ${m.want} px`);
          assert.equal(m.pageWider, false, 'Page wider than the window');
          if (viewName !== 'Hintergrundarbeiten') return;
          // A jump to the very top: the heading is in view and not below the main bars.
          await b.evaluate(`document.querySelector('${bar} a[data-arg="mon-t-quotas"]').click(); true`);
          await settle(400);
          const row =
            await b.evaluate(`(() => { const h = document.getElementById('mon-t-quotas').getBoundingClientRect();
            return { focused: document.activeElement.id, upper: h.top, lower: h.bottom,
              bar: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-top')) || 0, h: innerHeight }; })()`);
          assert.equal(row.focused, 'mon-t-quotas', 'Focus on the heading');
          assert.ok(
            row.upper >= row.bar - 1 && row.lower <= row.h,
            `Heading covered or not in view: ${JSON.stringify(row)}`,
          );
        });
});
