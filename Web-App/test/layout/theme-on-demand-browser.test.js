/**
 * Only the active theme loads; a switch loads the new stylesheet first and only then switches, and the
 * server releases it in the HTML, in Chrome with a real server.
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  in index.html the theme links again outside of the template → red:
 *      “themes” (all files at the start); releaseThemeStyles() not called in
 *      startPageHtml → red: same place (not released after reloading);
 *      in theme-boot.js applier without waiting → red: same place (switched
 *      before the stylesheets were there)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');
const { emptyOverview } = require('../helpers/overview');
const EMPTY = {
  success: true,
  currency: 'EUR',
  value_total: 0,
  sets: /** @type {unknown[]} */ ([]),
  parts: /** @type {unknown[]} */ ([]),
  figs: /** @type {unknown[]} */ ([]),
  total: 0,
};
/** @param {string} part */
const loaded =
  part => `performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes(${JSON.stringify(part)}))
  .map(n => new URL(n).pathname)`;

test('themes', { timeout: 300_000 }, async t => {
  const a = await startApp(t, {
    name: `uxr_${process.pid}`,
    holding: patternCollection,
    intercept: [
      { pattern: '*finance/*valuation*', contains: '/finance/valuation', response: { ...EMPTY, totals: {} } },
      { pattern: '*finance/*valuation*', contains: '/finance/parts-valuation', response: EMPTY },
      { pattern: '*finance/*valuation*', contains: '/finance/minifigs-valuation', response: EMPTY },
      // The overview brings the valued parts and figures along (pieces=1); empty like the valuations.
      {
        pattern: '*finance/overview*',
        contains: '/finance/overview',
        response: { ...emptyOverview(), pieces: { parts: [], figs: [] } },
      },
    ],
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  t.after(() =>
    fs.rmSync(path.join(__dirname, '..', '..', 'data', 'uploads', String(a.uid)), { recursive: true, force: true }),
  );
  await settle();
  await b.evaluate(`document.querySelector('#setup-modal.open [data-click="setupLater"]')?.click(); true`);

  await t.test('themes: only the active one, switching without reloading', async () => {
    /** @param {string | number} d */
    const files = d => ({ classic: [], hochglanz: ['noppe', 'hochglanz'] })[d] ?? [d];
    const start = await b.evaluate(`document.documentElement.dataset.theme`);
    const expected = files(start).map(d => `/themes/${d}.css`);
    assert.deepEqual((await b.evaluate(loaded('/themes/'))).sort(), expected.sort(), `Design ${start}`);

    await b.evaluate(
      `window.__keinNeuladen = 1; document.querySelector('[data-click="openView"][data-arg="profile"]').click(); true`,
    );
    await until(`!!document.getElementById('design-choice')?.options.length`, 'Designwahl');
    // When switching, the stylesheet must already carry rules.
    await b.evaluate(`window.__beimUmschalten = null;
      new MutationObserver((_, mo) => { if (document.documentElement.dataset.theme !== 'hochglanz') return;
        window.__beimUmschalten = [...document.styleSheets].filter(s => /themes\\/(noppe|hochglanz)\\.css/.test(s.href || '') && s.cssRules.length).length;
        mo.disconnect(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      const s = document.getElementById('design-choice'); s.value = 'hochglanz'; s.dispatchEvent(new Event('change', { bubbles: true })); true`);
    await until(`document.documentElement.dataset.theme === 'hochglanz'`, 'umgeschaltet');
    assert.equal(await b.evaluate(`window.__keinNeuladen`), 1, 'reloaded');
    assert.equal(await b.evaluate(`window.__beimUmschalten`), 2, 'switched before the stylesheets were there');

    await b.tab('Page.reload');
    await until(`document.getElementById('app')?.hidden === false`, 'neu geladen', 300);
    assert.equal(await b.evaluate(`document.documentElement.dataset.theme`), 'hochglanz');
    assert.deepEqual((await b.evaluate(loaded('/themes/'))).sort(), ['/themes/hochglanz.css', '/themes/noppe.css']);
    // Released in the HTML, not only by the script: this way the stylesheet holds the first image like any other.
    const html = await b.evaluate(`fetch('/', { credentials: 'same-origin' }).then(r => r.text())`);
    const template = html.indexOf('<template id="theme-styles">');
    /** @param {string} d */
    const place = d => html.indexOf(`href="/themes/${d}.css`);
    assert.ok(template > 0, 'no template');
    for (const d of ['noppe', 'hochglanz']) assert.ok(place(d) > 0 && place(d) < template, `${d} not free`);
    for (const d of ['brick', 'werkbank', 'farbfaecher']) assert.ok(place(d) > template, `${d} free`);
  });
});
