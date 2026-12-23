/**
 * On the phone every view names itself: at 320 and 390 px each route of route-paths.js shows its page
 * heading, visible and on the first screen; the collection's in the header row. A switch with aria-current
 * is no heading.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  mobile.css again `> .ph h1 { position: absolute; opacity: 0 }` for sets, parts and minifigures →
 *      red: “320 px: gallery”, “parts”, “minifigs” (heading invisible)
 * Counter-checks (measured 23.12.2026, each alone):
 *   C  mobile.css without `position: fixed` on the collection's h1 → red: “gallery”, “parts”, “minifigs”
 *      at 320 and 390 px (heading below the header)
 *   D  the collection's h1 with `right: 0` → red: same places (heading runs under the account button)
 * Counter-checks (planned, verify in test phase):
 *   B  `.ph h1` of the trash view given `hidden` → red: “320 px: trash” (no visible heading)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** The collection names itself in the header row instead of a row of its own above the cards. */
const IN_HEADER = new Set(['gallery', 'parts', 'minifigs']);

/** The active view's heading: visible (opacity and visibility counted), with text, inside the first screen. */
const HEADING = `(() => {
  const tab = document.querySelector('.tab.active');
  const h = tab?.querySelector('h1, [role="heading"][aria-level="1"]');
  if (!h) return { found: false, view: tab?.id ?? '' };
  const r = h.getBoundingClientRect();
  return { found: true, view: tab.id, text: h.textContent.replace(/\\u00AD/g, '').trim(),
    visible: h.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width > 1 && r.height > 1,
    onScreen: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth + 1,
    inHeader: (() => { const hd = document.querySelector('header').getBoundingClientRect();
      const acc = document.getElementById('btn-umenu').getBoundingClientRect();
      return r.top >= hd.top - 1 && r.bottom <= hd.bottom + 1 && r.right <= acc.left; })() };
})()`;

test('every view shows its heading on the phone', { concurrency: 1, timeout: 240_000 }, async t => {
  const app = await startApp(t, { name: `phone_heading_${process.pid}`, holding: patternCollection, phone: true });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  const { PATHS } = await import(
    pathToFileURL(path.join(__dirname, '..', '..', 'public', 'js', 'generic', 'route-paths.js')).href
  );
  const routes = Object.keys(PATHS);
  assert.ok(routes.length >= 20, `only ${routes.length} routes`);
  for (const width of [320, 390]) {
    await b.tab('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 2, mobile: true });
    for (const route of routes) {
      await t.test(`${width} px: ${route}`, async () => {
        await b.evaluate(`document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click());
          location.hash = '#/${PATHS[route]}'; true`);
        await until(`document.querySelector('.tab.active')?.id === 'tab-${route}'`, `view ${route}`, 150);
        await until(`!!document.querySelector('.tab.active h1')`, `heading of ${route}`, 100);
        await settle(5000);
        await b.evaluate('scrollTo(0, 0); true');
        const h = await b.evaluate(HEADING);
        assert.equal(h.found, true, `${route}: no heading`);
        assert.ok(h.text, `${route}: empty heading`);
        assert.equal(h.visible, true, `${route}: heading „${h.text}“ not visible`);
        assert.equal(h.onScreen, true, `${route}: heading „${h.text}“ outside the first screen`);
        if (IN_HEADER.has(route))
          assert.equal(h.inHeader, true, `${route}: heading „${h.text}“ not in the header next to the account button`);
      });
    }
  }
});
