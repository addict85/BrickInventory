/**
 * The page name drawn on the phone's header, in all six designs, light and dark: at least 4.5:1 on what is
 * really behind it (measured in the picture, since axe calls text over another element undecided), clear of
 * the logo, and still on the header after scrolling.
 *
 * Counter-checks (each alone):
 *   A  `color: var(--header-text, inherit)` removed in mobile.css → red: brick, noppe and hochglanz light
 *   B  `--logo-w` removed in themes/brick.css → red: “brick light”, “brick dark” (the name starts on the logo)
 *   C  the phone's brick header without `position: sticky` → red: “brick light”, “brick dark” (the header leaves)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const sharp = require(path.join(__dirname, '..', '..', 'node_modules', 'sharp'));
const DESIGNS = ['classic', 'brick', 'werkbank', 'farbfaecher', 'noppe', 'hochglanz'];

/** WCAG relative luminance. @param {number[]} rgb */
function luminance(rgb) {
  const [r = 0, g = 0, b = 0] = rgb.map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** @param {number} a @param {number} b */
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const NAME = `document.querySelector('.tab.active h1 > span:last-of-type')`;
/** The name's box and colour, the logo's and the header's box. */
const PLACE = `(() => { const box = e => { const r = e.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const range = document.createRange(); range.selectNodeContents(${NAME});
  return { name: box(range), color: getComputedStyle(${NAME}).color.match(/[\\d.]+/g).slice(0, 3).map(Number),
    logo: box(document.querySelector('header .logo-image')), header: box(document.querySelector('header')) }; })()`;

test('the page name on the phone header is readable in every design', { timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `phc_${process.pid}`,
    holding: patternCollection,
    phone: true,
    allDesigns: true,
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 640, deviceScaleFactor: 1, mobile: true });
  // The widest of the three names reaches furthest into a header that is not one flat colour.
  await b.evaluate(`location.hash = '#/minifiguren'; true`);
  await until(`!!document.querySelector('#tab-minifigs.active h1 > span')`, 'minifigures');
  await settle();
  for (const design of DESIGNS)
    for (const dark of [false, true]) {
      const name = `${design} ${dark ? 'dark' : 'light'}`;
      await t.test(name, async () => {
        await b.evaluate(`(() => { const d = document.documentElement; d.dataset.theme = '${design}';
          ${dark ? `d.dataset.dark = ''` : 'delete d.dataset.dark'}; scrollTo(0, 0); return true; })()`);
        await settle();
        const p = await b.evaluate(PLACE);
        assert.ok(p.name.left >= p.logo.right + 4, `${name}: the name starts on the logo (${JSON.stringify(p)})`);
        // Without the letters the picture shows what lies behind them.
        await b.evaluate(`(${NAME}.style.color = 'transparent', true)`);
        const { data } = await b.tab('Page.captureScreenshot', {
          format: 'png',
          clip: { x: p.name.left, y: p.name.top, width: p.name.right - p.name.left, height: 18, scale: 1 },
        });
        await b.evaluate(`(${NAME}.style.color = '', true)`);
        const raw = await sharp(Buffer.from(data, 'base64')).removeAlpha().raw().toBuffer();
        const text = luminance(p.color);
        let worst = Infinity;
        for (let i = 0; i < raw.length; i += 3)
          worst = Math.min(worst, contrast(text, luminance([raw[i] ?? 0, raw[i + 1] ?? 0, raw[i + 2] ?? 0])));
        assert.ok(raw.length > 3000, 'the picture shows the place of the name');
        assert.ok(worst >= 4.5, `${name}: ${worst.toFixed(2)}:1`);

        // The name is fixed to the screen: its header has to stay under it.
        await b.evaluate(`(scrollTo({ top: 120, behavior: 'instant' }), true)`);
        await settle();
        const q = await b.evaluate(PLACE);
        assert.ok(
          q.name.top >= q.header.top - 1 && q.name.bottom <= q.header.bottom + 1 && q.header.bottom > 20,
          `${name}: after scrolling the name leaves its header (${JSON.stringify(q)})`,
        );
      });
    }
});
