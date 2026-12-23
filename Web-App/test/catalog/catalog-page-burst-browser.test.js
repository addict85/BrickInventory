/**
 * The catalog loads only pages in view of a visible catalog, two at a time. Before, a resize while another
 * view was open (the phone keyboard closing with the wanted detail) measured every hidden block at 0 × 0
 * on one spot, and all of them were requested at once — hundreds of pages that emptied the database pool.
 *
 * Counter-checks (measured red here, one change each, reverted afterwards):
 *   A  _catalogShown() (public/js/components/catalog-pages.js) always true → red: “a hidden catalog fetches no page”
 *      (100 page requests after the resize)
 *   B  PAGES_AT_ONCE = 100 → red: “a jump loads only what is in view, two at a time” (requests at once)
 *   C  _loadVisiblePages() without the filter on the view window → red: “a jump loads only what is in view”
 *      (pages far from the view)
 *   D  loadPage() without _loadVisiblePages after a filled block → red: “a jump loads only what is in view”
 *      (the pages beyond the first two stay empty)
 *   E  (measured) _releaseFarPages() releases pages within the loading window again → red: “a jump loads
 *      only what is in view, two at a time” (five pages in view, four kept: one is never filled)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');

const SETS = 6000;
const PAGES = SETS / 60;
const WANTED = '#mk-list .mk-row[data-arg^="21371-1|"]';
/** @param {number} page */
const placeholder = page => `!!document.querySelector('#catalog-grid .cat-page-ph[data-page="${page}"]')`;

test('catalog pages: only what is in view, a few at a time', { timeout: 300000 }, async t => {
  const a = await startApp(t, {
    name: 'pageburst',
    holding: async (db, uid) => {
      await db.run(`INSERT INTO rb_themes (id, name) VALUES (721,'Ideas') ON CONFLICT DO NOTHING`);
      await db.run(`INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source)
        SELECT 'pb' || g || '-1', 'Set ' || g, 1950 + (g % 76), 721, 100, 'csv' FROM generate_series(1, ${SETS - 1}) g
        ON CONFLICT DO NOTHING`);
      await db.run(`INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source)
        VALUES ('21371-1','Super Mario',2024,721,100,'csv') ON CONFLICT DO NOTHING`);
      await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1,'21371-1','N')`, [uid]);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  /** Page requests of the catalog: sent ones, and the most that were open at once. */
  const pages = { sent: /** @type {number[]} */ ([]), open: new Set(), most: 0 };
  b.listener.push(d => {
    if (d.method === 'Network.requestWillBeSent') {
      const m = /\/api\/v2\/catalog\/sets\?.*\bpage=(\d+)/.exec(d.params.request.url);
      if (!m) return;
      pages.sent.push(Number(m[1]));
      pages.open.add(d.params.requestId);
      pages.most = Math.max(pages.most, pages.open.size);
    } else if (d.method === 'Network.loadingFinished' || d.method === 'Network.loadingFailed')
      pages.open.delete(d.params.requestId);
  });
  /** @param {number} mark */
  const since = mark => pages.sent.slice(mark);
  /** @param {number} width @param {number} height */
  const size = (width, height) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  await b.evaluate(`location.hash = '#/katalog'; true`);
  await until(placeholder(PAGES), 'catalog with placeholders', 300);
  await settle();

  await t.test('a hidden catalog fetches no page', async () => {
    await b.evaluate(`document.querySelector('.ntab[data-tab="wanted"]').click(); true`);
    await until(`!!document.querySelector(${JSON.stringify(WANTED)})`, 'wanted item');
    const mark = pages.sent.length;
    await b.evaluate(`document.querySelector(${JSON.stringify(WANTED)}).click(); true`);
    await until(`document.getElementById('mk-detail-modal').classList.contains('open')`, 'wanted detail');
    // The keyboard closing on a phone: the window changes size while the catalog is hidden.
    await size(1280, 700);
    await sleep(400);
    await b.evaluate(`document.querySelector('#mk-detail-modal [data-dialog-close]').click(); true`);
    await size(1280, 900);
    await b.evaluate(`scrollTo(0, 200); true`);
    await sleep(600);
    await settle();
    assert.deepEqual(since(mark), [], 'catalog pages requested while the wanted list was open');
  });

  await t.test('scrolling loads the next page', async () => {
    await b.evaluate(`document.querySelector('.ntab[data-tab="catalog"]').click(); scrollTo(0, 0); true`);
    await until(placeholder(PAGES), 'catalog again', 300);
    await settle();
    await b.evaluate(`document.querySelector('#catalog-grid .cat-page[data-page="2"]').scrollIntoView(); true`);
    await until(`!(${placeholder(2)})`, 'page 2 filled', 100);
    await b.evaluate(`document.querySelector('#catalog-grid .cat-page[data-page="3"]').scrollIntoView(); true`);
    await until(`!(${placeholder(3)})`, 'page 3 filled after scrolling on', 100);
  });

  await t.test('a jump loads only what is in view, two at a time', async () => {
    // A tall window holds several empty blocks at once: more pages in view than slots.
    await size(1280, 9000);
    // The taller window itself brings the pages at the top into view; they load because of the resize,
    // not the jump, so the count starts only once they are in (CI saw 4 and 5 counted against the jump).
    const atTop = await b.evaluate(`[...document.querySelectorAll('#catalog-grid .cat-page')]
      .filter(el => { const r = el.getBoundingClientRect(); return r.bottom >= 0 && r.top <= innerHeight; })
      .map(el => Number(el.dataset.page))`);
    await until(
      `${JSON.stringify(atTop)}.every(p => !document.querySelector('#catalog-grid .cat-page-ph[data-page="' + p + '"]'))`,
      `pages ${atTop} at the top filled`,
      150,
    );
    await settle();
    const mark = pages.sent.length;
    pages.most = 0;
    await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight / 2); true`);
    await sleep(300);
    const inView = await b.evaluate(`[...document.querySelectorAll('#catalog-grid .cat-page')]
      .filter(el => { const r = el.getBoundingClientRect(); return r.bottom >= -600 && r.top <= innerHeight + 600; })
      .map(el => Number(el.dataset.page))`);
    assert.ok(inView.length > 2, `test setup: ${inView.length} pages in view, more than the slots`);
    const filled = `${JSON.stringify(inView)}.every(p => !document.querySelector('#catalog-grid .cat-page-ph[data-page="' + p + '"]'))`;
    await until(filled, `pages ${inView} filled`, 150);
    // Time for anything still queued: a page far from the view would be requested now.
    await sleep(1500);
    await settle();
    const sent = since(mark);
    const reach = [Math.min(...inView) - 1, Math.max(...inView) + 1];
    assert.deepEqual(
      sent.filter(p => p < reach[0] || p > reach[1]),
      [],
      `pages far from the view (${inView.join(',')}): ${sent.join(',')}`,
    );
    assert.ok(pages.most <= 2, `${pages.most} page requests at once`);
    await size(1280, 900);
  });
});
