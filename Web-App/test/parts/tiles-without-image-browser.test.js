/**
 * Tiles without an image, in real Chrome: the placeholder box sits on the tile's centre axis and its icon in the
 * middle of the box, and name, quantity and price of the tiles captured by hand share that axis.
 *
 * Counter-checks (26.12.2026, each alone):
 *   A  :is(.man-tile-img, …).image-ph without display:flex in styles.css → red: “tiles without an image are centred” (the
 *      icon 16 px up and left)
 *   B  .tag-row-center without its centring → red: the same test (quantity at the left edge)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { holdsSet, holdsPart, holdsMinifig } = require('../helpers/inventory');

/** For the first tile `sel`: how far the centres of its placeholder, the icon and the content lie from the tile's. */
const OFFSETS = (/** @type {string} */ sel, /** @type {string[]} */ parts) => `(() => {
  const tile = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.checkVisibility() && x.querySelector('.image-ph'));
  if (!tile) return null;
  const centre = r => [r.left + r.width / 2, r.top + r.height / 2];
  const box = tile.querySelector('.image-ph').getBoundingClientRect();
  const icon = tile.querySelector('.image-ph').firstElementChild.getBoundingClientRect();
  const t = centre(tile.getBoundingClientRect()), b = centre(box), i = centre(icon);
  const out = { box: b[0] - t[0], iconX: i[0] - b[0], iconY: i[1] - b[1] };
  for (const s of ${JSON.stringify(parts)}) {
    // What one sees of it: the hidden prefix and condition are for screen readers.
    const seen = [...tile.querySelector(s).childNodes].filter(n => !n.classList?.contains('vh') && !n.classList?.contains('visually-hidden'));
    const rects = seen.flatMap(n => { const r = document.createRange(); r.selectNode(n); return [...r.getClientRects()]; }).filter(r => r.width);
    out[s] = (Math.min(...rects.map(r => r.left)) + Math.max(...rects.map(r => r.right))) / 2 - t[0];
  }
  return out;
})()`;

test('tiles without an image are centred', { concurrency: 1, timeout: 200_000 }, async t => {
  const a = await startApp(t, {
    name: `noimg_${process.pid}`,
    holding: async (db, uid) => {
      await holdsSet(db, uid, `ni${process.pid}-1`, 1, { price: 10 });
      await holdsPart(db, uid, `np${process.pid}`, { colorId: 4, quantity: 12, price: 0.5, condition: 'U' });
      await holdsPart(db, uid, `nq${process.pid}`, { setNumber: `ni${process.pid}-1`, colorId: 4, quantity: 2 });
      await holdsMinifig(db, uid, `nf${process.pid}`, { quantity: 2, price: 3 });
      await holdsMinifig(db, uid, `ng${process.pid}`, { setNumber: `ni${process.pid}-1`, quantity: 1 });
    },
  });
  if (a.reason) return t.skip(a.reason);
  const { b, until, settle } = a;
  /** @type {[string, string, string[]][]} */
  const kinds = [
    ['#/sammlung', '#gallery .sc', []],
    ['#/teile', '#manual-parts-list .man-tile', ['.tile-open', '.tag-row-center', '.man-price']],
    ['#/teile', '#parts-main .part-card', []],
    ['#/minifiguren', '#manual-figs-list .man-tile', ['.tile-open', '.tag-row-center', '.man-price']],
    ['#/minifiguren', '#tab-minifigs .part-card', []],
  ];
  for (const width of [1280, 390]) {
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
    for (const [hash, sel, parts] of kinds) {
      await b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
      await until(`!!(${OFFSETS(sel, [])})`, `${sel} at ${width}`);
      await settle();
      const off = await b.evaluate(OFFSETS(sel, parts));
      for (const [part, px] of Object.entries(off))
        assert.ok(Math.abs(Number(px)) <= 1.5, `${sel} at ${width} px: ${part} lies ${px} px off the centre`);
    }
  }
});
