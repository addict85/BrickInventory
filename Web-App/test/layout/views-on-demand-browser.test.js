/**
 * The page after a login in Chrome with the delivered, split bundle: the views and dialogs mount when they
 * first open (generic/templates.js mountView), so the page's own structure stays under 800 elements however
 * many views the app has; the list's drawn entries are the list's budget (at most 300, windowed-rows.js).
 * A view opened later arrives with its markup, its head (generic/page-head.js) and its stylesheet
 * (core/part-styles.js).
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  loadPartStyles() not called in on-demand.js loadPart() → red: “parts open with their page, head and
 *      stylesheet” (no link[data-part="parts"])
 * Counter-checks (planned, verify in test phase):
 *   A  `<!-- include parts/parts.html -->` back into views/index.html (mountView keeps a filled placeholder)
 *      → red: “the page's structure stays small” and “parts open with their page …” (#tab-parts filled at once)
 *   B  parkLoginScreen() not called in app-shell.js → red: “the login form left the page”
 *   C  registerCapture('set', …) replaced by mountView(addSetTemplate) at the top of set-add.js → red: “a
 *      dialog joins with its first opening”
 *   E  drawPageHeads() dropped from prepare() in generic/templates.js → red: same place (no .ptitle)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const SETS = 60;
const sets = Array.from({ length: SETS }, (_, i) => ({
  set_number: `${10000 + i}-1`,
  name: `Set ${i}`,
  quantity: 1,
  theme: 'City',
  year: 2020,
  num_parts: 100,
}));

/** Elements of the page, without those inside a drawn list entry (they count against the list's budget). */
const STRUCTURE = `(() => {
  const all = document.querySelectorAll('*').length;
  const entries = [...document.querySelectorAll('[data-win]')];
  const inEntries = entries.reduce((n, e) => n + 1 + e.querySelectorAll('*').length, 0);
  return { all, structure: all - inEntries, entries: entries.length };
})()`;

test('views and dialogs mount on demand; the page stays small', { concurrency: 1, timeout: 240_000 }, async t => {
  const app = await startApp(t, {
    name: `lazy_${process.pid}`,
    bundle: 'delivered',
    intercept: [
      {
        pattern: '*v2/sets?*',
        contains: '/v2/sets?',
        response: { success: true, sets, count: SETS, total: SETS, themes: ['City'], next_cursor: null },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await until(`document.querySelectorAll('#gallery .sc').length > 0`, 'the collection drew its sets');
  await settle();

  await t.test("the page's structure stays small", async () => {
    const m = await b.evaluate(STRUCTURE);
    assert.ok(m.structure < 800, `the page holds ${m.structure} elements besides the list (all: ${m.all})`);
    assert.ok(m.entries > 0 && m.entries <= 300, `${m.entries} list entries drawn`);
    const empty = await b.evaluate(
      `['tab-parts', 'tab-minifigs', 'tab-wanted', 'tab-finance', 'tab-catalog', 'tab-partslist', 'tab-profile', 'set-modal', 'cat-modal']
        .filter(id => (document.getElementById(id)?.childElementCount ?? 0) > 0)`,
    );
    assert.deepEqual(empty, [], 'views and dialogs nobody opened yet are already on the page');
  });

  await t.test('the login form left the page', async () => {
    assert.equal(await b.evaluate(`document.getElementById('login-screen')`), null);
  });

  await t.test('a dialog joins with its first opening', async () => {
    assert.equal(await b.evaluate(`document.getElementById('add-set-modal').childElementCount`), 0);
    await b.evaluate(`document.querySelector('#tab-gallery [data-click="openCapture"][data-arg="set"]').click(); true`);
    await until(`document.getElementById('add-set-modal')?.classList.contains('open')`, 'the add dialog opened');
    assert.ok(await b.evaluate(`!!document.getElementById('add-num')`), 'its field is there');
    await b.evaluate(`document.querySelector('#add-set-modal [data-dialog-close]')?.click(); true`);
  });

  await t.test('parts open with their page, head and stylesheet', async () => {
    await b.evaluate(`location.hash = '#/teile'; true`);
    await until(`!!document.querySelector('#tab-parts.active .ph h1.ptitle')`, 'the parts page with its head');
    const m = await b.evaluate(`({
      title: document.querySelector('#tab-parts .ptitle').textContent.trim(),
      sub: !!document.querySelector('#tab-parts .ptitle-sub'),
      undrawn: document.querySelectorAll('[data-page-head]').length,
      style: !!document.querySelector('link[data-part="parts"]'),
      app: !!document.querySelector('link[data-part="app"]'),
      win: document.title,
    })`);
    assert.equal(m.title, 'Teile');
    assert.ok(m.sub, 'the subtitle is drawn');
    assert.equal(m.undrawn, 0, 'a head is left undrawn');
    assert.ok(m.style && m.app, 'the stylesheets of the app and the parts view joined the page');
    assert.match(m.win, /^Teile – BrickInventory/);
  });
});
