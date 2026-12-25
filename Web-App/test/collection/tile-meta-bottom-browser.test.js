/**
 * On the desktop the meta block of a tile (year, theme, badges, date, price) sits at the bottom, level
 * with its neighbours in the row, in real Chrome.
 *
 * Counter-checks (measured 08.12.2026, each alone):
 *   A  styles.css `.sname` back with min-height:2.6em → red: “tiles: the meta block sits at the bottom of
 *      the row” (two lines under «Titanic»)
 *
 * Counter-checks (17.12.2026, intended):
 *   B  `margin-top:auto` dropped from `:is(#gallery,#catalog-grid) .smeta` → red: “tiles: the meta block
 *      sits at the bottom of the row” (a one-line name pulls its meta block up)
 *
 * Without Chrome it is skipped. Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

test('tiles on the desktop', { timeout: 300_000 }, async t => {
  const app = await startApp(t, { name: `narrow_${process.pid}`, holding: patternCollection });
  if (app.reason) return t.skip(app.reason);
  const { b, until, settle } = app;
  await settle();

  await t.test('tiles: the meta block sits at the bottom of the row', async () => {
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
    await until(`document.querySelectorAll('#gallery .sc').length >= 4`, 'Kacheln');
    await settle();
    const m = await b.evaluate(`(() => {
      const tile = name => [...document.querySelectorAll('#gallery .sc')].find(s => s.querySelector('.sname').textContent.trim().endsWith(' ' + name));
      const of = name => { const s = tile(name); const n = s.querySelector('.sname').getBoundingClientRect();
        const line = parseFloat(getComputedStyle(s.querySelector('.sname')).lineHeight);
        return { lines: Math.round(n.height / line), gap: Math.round(s.querySelector('.smeta').getBoundingClientRect().top - n.bottom) }; };
      // Per row: from the meta block's bottom to the tile's bottom, among tiles whose date and price take the
      // same room. Pushed down, the block ends at the same height whatever the name above it.
      const rows = new Map();
      for (const s of document.querySelectorAll('#gallery .sc')) {
        const r = s.getBoundingClientRect();
        const date = s.querySelector('.tile-date')?.getBoundingClientRect().height ?? 0;
        const price = s.querySelector('.price-badge:not([hidden])')?.getBoundingClientRect().height ?? 0;
        const key = Math.round(r.top) + '|' + Math.round(date) + '|' + Math.round(price);
        rows.set(key, [...(rows.get(key) || []), Math.round(r.bottom - s.querySelector('.smeta').getBoundingClientRect().bottom)]);
      }
      const uneven = [...rows.values()].filter(v => v.length > 1 && Math.max(...v) - Math.min(...v) > 1);
      return { short: of('Titanic'), long: of('Millennium Falcon Ultimate Collector Series'),
        compared: [...rows.values()].filter(v => v.length > 1).length, uneven }; })()`);
    assert.equal(m.long.lines, 2, `test data: the long name is not on two lines (${JSON.stringify(m)})`);
    assert.equal(m.short.lines, 1, `blank line under «Titanic» (${JSON.stringify(m)})`);
    assert.ok(m.compared > 0, `no row with comparable tiles (${JSON.stringify(m)})`);
    assert.deepEqual(m.uneven, [], `meta blocks at different heights in a row (${JSON.stringify(m)})`);
  });
});
