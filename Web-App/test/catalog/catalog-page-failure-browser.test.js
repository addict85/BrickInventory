/**
 * A catalog page that fails while scrolling says so in its own place and offers "try again", in real Chrome:
 * a grey block alone told neither. Nothing asks for it on its own meanwhile; the button or the connection coming
 * back loads it.
 *
 * Counter-checks (02.01.2027):
 *   A  loadPage() without _showFailed() → red: “the failed page names the reason and offers it again”
 *   B  the failed pages not left out in _loadVisiblePages() → red: “scrolling does not ask again”
 *   C  .more-failed without position:sticky in styles.css → red: “… stays in view inside the tall block”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');

test('a catalog page that fails', { timeout: 300000 }, async t => {
  const a = await startApp(t, {
    name: 'pagefail',
    holding: async db => {
      await db.run(`INSERT INTO rb_themes (id, name) VALUES (721,'Ideas') ON CONFLICT DO NOTHING`);
      await db.run(`INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source)
        SELECT 'pf' || g || '-1', 'Set ' || g, 1950 + (g % 76), 721, 100, 'csv' FROM generate_series(1, 600) g
        ON CONFLICT DO NOTHING`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  const size = (/** @type {number} */ width, /** @type {number} */ height) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const block = (/** @type {number} */ n) => `document.querySelector('#catalog-grid .cat-page[data-page="${n}"]')`;
  await size(390, 844);
  await b.evaluate(`location.hash = '#/katalog'; true`);
  await until(`!!${block(4)}`, 'catalog with its blocks', 300);
  await settle();
  // The page's own fetch answers for page 4 as a server in trouble would.
  await b.evaluate(`window.__asked = 0; window.__broken = true; const f = window.fetch;
    window.fetch = (u, o) => /catalog\\/sets\\?.*\\bpage=4\\b/.test(String(u?.url ?? u)) && window.__broken
      ? (window.__asked++, Promise.resolve(new Response('{"success":false,"error":"boom"}', { status: 500, headers: { 'Content-Type': 'application/json' } })))
      : f(u, o); true`);

  await t.test('the failed page names the reason and offers it again', async () => {
    await b.evaluate(`${block(4)}.scrollIntoView(); true`);
    await until(`!!${block(4)}.querySelector('[role=alert] button')`, 'message in the block', 100);
    const text = await b.evaluate(`${block(4)}.textContent`);
    assert.match(text, /Weitere Einträge konnten nicht geladen werden/);
    assert.match(text, /Erneut versuchen/);
  });

  await t.test('the message stays in view inside the tall block', async () => {
    await b.evaluate(`scrollBy(0, 1200); true`);
    await sleep(100);
    const top = await b.evaluate(`${block(4)}.querySelector('button').getBoundingClientRect().top`);
    assert.ok(top > 0 && top < 844, `button at ${top}`);
  });

  await t.test('scrolling does not ask again', async () => {
    for (const y of [-300, 300, -300]) {
      await b.evaluate(`scrollBy(0, ${y}); true`);
      await sleep(300);
    }
    assert.equal(await b.evaluate('window.__asked'), 1);
  });

  await t.test('the button loads it, and the focus goes on into the page', async () => {
    await b.evaluate(`window.__broken = false; ${block(4)}.querySelector('button').click(); true`);
    await until(`${block(4)}.querySelectorAll('.sc').length === 60`, 'page 4 filled', 100);
    await until(`${block(4)}.contains(document.activeElement)`, 'focus in the page', 50);
  });
});
