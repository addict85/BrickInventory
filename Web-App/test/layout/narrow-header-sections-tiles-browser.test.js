/**
 * 320 px with 200 % text (page font and browser setting) in real Chrome: the page title in the header
 * does not run under the account button, the section tabs of settings and account stand whole
 * (wrapped, not cut off at a scrolling edge), and the bottom bar keeps one row — icons only, each with
 * its name as aria-label. On the desktop, a tile with a one-line set name has no blank line before
 * «Jahr · Thema».
 *
 * Counter-checks (measured 08.12.2026, each alone):
 *   A  mobile.css `.hright { min-width: auto }` back to min-width: 0 → red: “320 px, page 200 %” and
 *      “320 px, browser 200 %” (page title overlaps the account button)
 *   B  the wrapping rule of the section tabs in `@container main (max-width: 15em)` removed → red: both
 *      (“Erscheinungsbild … cut off”)
 *   C  the old two-row bar with names (flex 0 0 33.333 %) back → red: both (bar in 2 rows)
 *   D  i18n.js without aria-label on the tabs → red: both (icon without a name)
 *   E  styles.css `.sname` back with min-height:2.6em → red: “tiles: no blank line under a short name”
 *
 * Without Chrome it is skipped. Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const FRAME = 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))';

/** Header, section tabs and bar of the open page, as findings. */
const MEASURE = `(() => {
  const f = [];
  const box = e => e.getBoundingClientRect();
  const cross = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const button = box(document.getElementById('btn-umenu'));
  for (const e of document.querySelectorAll('header .logo .brand, header .logo .header-view'))
    if (e.checkVisibility() && cross(box(e), button)) f.push('Kopf: «' + e.textContent.trim() + '» unter dem Kontoknopf');
  for (const nav of document.querySelectorAll('.tab.active :is(.account-nav, .settings-nav)')) {
    if (!nav.checkVisibility()) continue;
    const n = box(nav);
    if (nav.scrollWidth > nav.clientWidth + 1) f.push('Abschnitte scrollen waagerecht');
    for (const a of nav.querySelectorAll('.settings-link')) {
      const r = box(a);
      if (a.checkVisibility() && (r.left < n.left - 1 || r.right > n.right + 1 || r.right > innerWidth + 1))
        f.push('Abschnitt «' + a.textContent.trim() + '» abgeschnitten');
    }
  }
  const tabs = [...document.querySelectorAll('nav .ntab')].filter(t => t.checkVisibility());
  if (new Set(tabs.map(t => Math.round(box(t).top))).size > 1) f.push('Leiste in ' + new Set(tabs.map(t => Math.round(box(t).top))).size + ' Zeilen');
  for (const t of tabs) {
    const l = t.querySelector('.tab-label');
    if (box(l).width <= 1 && !(t.getAttribute('aria-label') || '').trim()) f.push('Leiste: Symbol ohne Namen');
    if (box(l).width > 1 && l.scrollWidth > l.clientWidth + 1) f.push('Leiste: «' + l.textContent.trim() + '» abgeschnitten');
    if (!t.querySelector('.ico')?.checkVisibility() && box(l).width <= 1) f.push('Leiste: weder Symbol noch Name');
  }
  return f; })()`;

test('320 px, 200 % text: header, section tabs, bar; tiles', { timeout: 300_000 }, async t => {
  const app = await startApp(t, { name: `narrow_${process.pid}`, holding: patternCollection });
  if (app.reason) return t.skip(app.reason);
  const { b, until, settle } = app;
  await settle();

  await t.test('tiles: no blank line under a short name', async () => {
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
      return { short: of('Titanic'), long: of('Millennium Falcon Ultimate Collector Series') }; })()`);
    assert.equal(m.long.lines, 2, `test data: the long name is not on two lines (${JSON.stringify(m)})`);
    assert.equal(m.short.lines, 1, `blank line under «Titanic» (${JSON.stringify(m)})`);
    assert.ok(
      m.short.gap <= m.long.gap + 1,
      `«Titanic» further from Jahr · Thema than a long name (${JSON.stringify(m)})`,
    );
  });

  for (const mode of ['page', 'browser']) {
    await t.test(`320 px, ${mode} 200 %`, async () => {
      await b.tab('Emulation.setDeviceMetricsOverride', {
        width: 320,
        height: 640,
        deviceScaleFactor: 1,
        mobile: true,
      });
      if (mode === 'page')
        await b.evaluate(`document.documentElement.style.setProperty('font-size', '200%', 'important'); true`);
      else await b.tab('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
      const findings = [];
      try {
        for (const [where, open] of [
          ['Server-Verwaltung', `document.querySelector('.ntab[data-tab="settings"]').click()`],
          ['Konto', `document.querySelector('#umenu-pop [data-more-id="profile"]').click()`],
          ['Sammlung', `document.querySelector('.ntab[data-tab="gallery"]').click()`],
        ]) {
          await b.evaluate(`${open}; scrollTo(0, 0); true`);
          await settle();
          // Scrolled: the page title moves into the header.
          await b.evaluate(`scrollTo(0, 600); true`);
          await b.evaluate(FRAME);
          await new Promise(r => setTimeout(r, 300));
          for (const x of await b.evaluate(MEASURE)) findings.push(`${where}: ${x}`);
        }
      } finally {
        await b.evaluate(`document.documentElement.style.removeProperty('font-size'); scrollTo(0, 0); true`);
        await b.tab('Page.setFontSizes', { fontSizes: { standard: 16, fixed: 13 } });
      }
      assert.deepEqual([...new Set(findings)], []);
    });
  }
});
