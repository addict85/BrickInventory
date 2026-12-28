/**
 * “Back to top” in real Chrome: hidden at the top, shown after one screen height, on the phone above the
 * bottom bar and above the floating add button, never on top of it. A click goes to the top and puts the
 * focus on the content, then the button hides again.
 *
 * Counter-checks (measured 10.12.2026, each alone, bundle rebuilt):
 *   A  in to-top.js `button.hidden = …` deleted → red: “shown after scrolling” (it never shows)
 *   B  in to-top.js the class to-top-high no longer set → red: “phone sets: above the add button”
 *   C  in to-top.js the focus line deleted → red: “… focus on the content”
 *   D  in router.js reportView() without `window.scrollTo` → red: “another tab opens at its top”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const STATE = `(() => {
  const b = document.getElementById('to-top');
  const r = b.getBoundingClientRect();
  const fab = document.querySelector('.tab.active .button-floating');
  const f = fab && getComputedStyle(fab).position === 'fixed' ? fab.getBoundingClientRect() : null;
  const bar = document.querySelector('nav:not(.settings-nav)').getBoundingClientRect();
  return {
    visible: !b.hidden && r.width > 0,
    right: Math.round(innerWidth - r.right),
    overFab: f ? r.bottom <= f.top : null,
    overBar: getComputedStyle(document.querySelector('nav:not(.settings-nav)')).position === 'fixed' ? r.bottom <= bar.top : null,
    y: scrollY,
    focus: document.activeElement?.id,
  };
})()`;

test('back to top', { timeout: 240_000 }, async t => {
  const app = await startApp(t, { name: `totop_${process.pid}`, holding: patternCollection });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  /** @type {Array<[string, number, number, boolean, string]>} */
  const cases = [
    ['desktop sets', 1280, 420, false, '#/sammlung'],
    ['phone sets', 390, 844, true, '#/sammlung'],
    ['phone catalog', 390, 844, true, '#/katalog'],
  ];
  for (const [name, width, height, phone, hash] of cases) {
    await t.test(name, async () => {
      await app.b.tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone });
      // The sample collection is short: the page gets room to scroll several screen heights.
      await app.b.evaluate(`(() => { if (!window.__tall) { const s = new CSSStyleSheet(); s.replaceSync('main{min-height:4000px}');
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; window.__tall = 1; }
        location.hash = '${hash}'; scrollTo(0, 0); return true; })()`);
      await app.settle(1500);
      assert.equal((await app.b.evaluate(STATE)).visible, false, 'hidden at the top');
      await app.b.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`);
      await app.settle(500);
      const down = await app.b.evaluate(STATE);
      assert.ok(down.y > height, `${name}: page too short to test (${down.y})`);
      assert.ok(down.visible, `${name}: shown after scrolling`);
      assert.ok(down.right >= 16, `${name}: next to the scroll bar, not on it (${down.right} px)`);
      if (down.overFab !== null) assert.ok(down.overFab, `${name}: above the add button`);
      if (down.overBar !== null) assert.ok(down.overBar, `${name}: above the bottom bar`);
      await app.b.evaluate(`document.getElementById('to-top').click(); true`);
      await app.until(`scrollY === 0`, `${name}: back at the top`);
      await app.settle(300);
      const up = await app.b.evaluate(STATE);
      assert.equal(up.focus, 'content', `${name}: focus on the content`);
      assert.equal(up.visible, false, `${name}: hidden again`);
    });
  }
  await t.test('another tab opens at its top', async () => {
    await app.b.evaluate(`scrollTo(0, 900); true`);
    await app.until(`scrollY > 800`, 'scrolled down in the catalog');
    await app.b.evaluate(`document.querySelector('.ntab[data-tab="partslist"]').click(); true`);
    await app.settle(300);
    assert.equal(await app.b.evaluate(`scrollY`), 0);
  });
});
