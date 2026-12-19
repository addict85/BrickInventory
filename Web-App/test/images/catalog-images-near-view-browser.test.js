/**
 * Catalog tiles load their image only near the view (images.js loadNearView): tiles further away are not
 * requested, a load scrolled past unfinished is cancelled, and a tile whose image failed (429/503 from a busy
 * proxy) is asked again until it shows the image. The image proxy is answered by the test through the
 * DevTools protocol, so the order and the failures are the test's.
 *
 * Counter-checks (07.12.2026, each alone, measured red):
 *   A  catCard without `nearView: true` (catalog-card.js) → red “only tiles near the view …” (the browser's
 *      lazy margin requested tiles far below the view), and the other two
 *   B  loadNearView without removeAttribute('src') when a tile leaves → red “a load scrolled past …”
 *      (nothing cancelled)
 *   C  retryNearView returns false at once → red “a tile whose image failed …” (placeholder after one retry)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp, sleep } = require('../helpers/app-browser');

const SETS = 1200;
const FIRST = 'zz1-1';
/** Pixels the near view reaches beyond the window (NEAR_VIEW_MARGIN in images.js). */
const MARGIN = 300;
/** @param {string} url */
const setOf = url => /media%2Fsets%2F([^.%]+)\.jpg/.exec(url)?.[1] ?? '';

test('catalog images: near the view only, cancelled when scrolled past, asked again', { timeout: 300000 }, async t => {
  const a = await startApp(t, {
    name: 'nearview',
    holding: async db => {
      await db.run(`INSERT INTO rb_themes (id, name) VALUES (721,'Ideas') ON CONFLICT DO NOTHING`);
      await db.run(`INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source)
        SELECT 'nv' || g || '-1', 'Set ' || g, 2000, 721, 100, 'csv' FROM generate_series(1, ${SETS - 1}) g
        ON CONFLICT DO NOTHING`);
      // The newest year sorts first: this tile is in view from the start.
      await db.run(
        `INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source)
        VALUES ($1,'First',2099,721,100,'csv') ON CONFLICT DO NOTHING`,
        [FIRST],
      );
      await db.run(
        `INSERT INTO set_catalog (set_number, image_url)
        SELECT set_num, 'https://cdn.rebrickable.com/media/sets/' || set_num || '.jpg' FROM rb_sets
         WHERE set_num LIKE 'nv%' OR set_num = $1
        ON CONFLICT (set_number) DO UPDATE SET image_url = EXCLUDED.image_url, image_local = NULL`,
        [FIRST],
      );
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  const sharp = require(path.join(__dirname, '..', '..', 'node_modules', 'sharp'));
  const PNG = (
    await sharp({ create: { width: 40, height: 30, channels: 3, background: '#3366aa' } })
      .png()
      .toBuffer()
  ).toString('base64');

  /** Image requests by set; `hold` keeps answers back, `failFirst` answers 503 that many times. */
  const asked = /** @type {string[]} */ ([]);
  const cancelled = new Set();
  const byRequest = new Map();
  let hold = (/** @type {string} */ _set) => false;
  let failFirst = 0;
  b.listener.push(d => {
    if (d.method === 'Network.requestWillBeSent' && /img-proxy/.test(d.params.request.url))
      byRequest.set(d.params.requestId, setOf(d.params.request.url));
    if (d.method === 'Network.loadingFailed' && d.params.canceled && byRequest.has(d.params.requestId))
      cancelled.add(byRequest.get(d.params.requestId));
    if (d.method !== 'Fetch.requestPaused') return;
    const set = setOf(d.params.request.url);
    asked.push(set);
    if (hold(set)) return;
    const fail = set === FIRST && failFirst > 0;
    if (fail) failFirst--;
    b.tab('Fetch.fulfillRequest', {
      requestId: d.params.requestId,
      responseCode: fail ? 503 : 200,
      responseHeaders: fail
        ? [
            { name: 'Retry-After', value: '2' },
            { name: 'Cache-Control', value: 'no-store' },
          ]
        : [
            { name: 'Content-Type', value: 'image/png' },
            { name: 'Cache-Control', value: 'no-store' },
          ],
      body: fail ? '' : PNG,
    }).catch(() => {});
  });
  await b.tab('Fetch.enable', { patterns: [{ urlPattern: '*img-proxy*', requestStage: 'Request' }] });
  failFirst = 3;
  await b.evaluate(`location.hash = '#/katalog'; true`);
  await until(`!!document.querySelector('#catalog-grid .cat-page[data-page="2"]')`, 'catalog', 300);
  await settle();

  await t.test('a tile whose image failed is asked again until it shows the image', async () => {
    await until(
      `(() => { const box = document.querySelector('#catalog-grid .sc[data-sn="${FIRST}"] .sci');
        const img = box?.querySelector('img[data-src]');
        return !!img && !img.hidden && img.complete && img.naturalWidth > 0 && !box.querySelector('.image-ph'); })()`,
      'the first tile shows its image',
      200,
    );
    assert.equal(asked.filter(s => s === FIRST).length, 4, 'three failures and the load that worked');
  });

  await t.test('only tiles near the view are requested', async () => {
    await sleep(800);
    const far = await b.evaluate(`[...document.querySelectorAll('#catalog-grid .sc')]
      .filter(el => { const r = el.getBoundingClientRect(); return r.top > innerHeight + ${MARGIN} || r.bottom < -${MARGIN}; })
      .map(el => el.dataset.sn)`);
    assert.ok(far.length > 20, `test setup: ${far.length} tiles far from the view`);
    const requestedFar = far.filter((/** @type {string} */ sn) => asked.includes(sn));
    assert.deepEqual(requestedFar, [], 'tiles far from the view were requested');
  });

  await t.test('a load scrolled past unfinished is cancelled', async () => {
    hold = set => set !== FIRST;
    const before = asked.length;
    await b.evaluate(`document.querySelector('#catalog-grid .cat-page[data-page="2"]').scrollIntoView(); true`);
    await until(`!document.querySelector('#catalog-grid .cat-page-ph[data-page="2"]')`, 'page 2 filled', 100);
    const page2 = await b.evaluate(
      `[...document.querySelectorAll('#catalog-grid .cat-page[data-page="2"] .sc')].map(el => el.dataset.sn)`,
    );
    const heldNow = () => asked.slice(before).filter(s => page2.includes(s));
    for (let i = 0; i < 50 && !heldNow().length; i++) await sleep(100);
    const held = heldNow();
    assert.ok(held.length > 0, `page 2 asked for no image (${asked.slice(before).join(',')})`);
    await b.evaluate(`scrollTo(0, 0); true`);
    for (let i = 0; i < 50 && !held.every(s => cancelled.has(s)); i++) await sleep(100);
    assert.ok(
      held.every(s => cancelled.has(s)),
      `not cancelled: ${held.filter(s => !cancelled.has(s)).join(',')}`,
    );
  });
});
