/**
 * The start on a phone in small steps: a set link draws its dialog before the collection behind it, the
 * collection's cards beyond the first screen follow in steps of their own and all arrive, and the key
 * figures arriving after the cards push nothing down. Real Chrome at 390 × 844, 30 sets, the figures and
 * the set's own answers delayed so that each arrives in the order that used to go wrong.
 *
 * Counter-checks (measured 24.12.2026, each on its own, bundle rebuilt):
 *   A  app-shell.js routeInNextTask() without the wait for the dialog (collectionTurn always resolved)
 *      → red: "set link: dialog before the collection" (the first card came before the dialog showed its
 *      set)
 *   B  windowed-rows.js windowRowsInSteps() with one step instead of the loop → red: "every card of the
 *      first page" (24 of 30 cards, timeout)
 *   C  collection.js loadGallery() without waiting for the figures → red: "figures after the cards: nothing
 *      moves" (the filter bar slid down by a line once they came)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet } = require('../helpers/inventory');

const SETS = Array.from({ length: 30 }, (_, i) => `${96001 + i}-1`);
const LINKED = SETS[0];

/** Figures long enough to wrap to a second line at phone width. */
const STATS = {
  success: true,
  stats: {
    total_sets: 1234,
    total_quantity: 2345,
    total_parts: 123456,
    set_parts: 120000,
    manual_parts: 3456,
    total_minifigs: 1234,
    total_instructions: 12,
  },
};

/** What the dialog's title said when the first card appeared, and the filter bar's position in every frame. */
const RECORD = `(() => {
  window.__firstCardTitle = null;
  window.__filterBar = [];
  new MutationObserver(() => {
    if (window.__firstCardTitle === null && document.querySelector('#gallery .sc'))
      window.__firstCardTitle = document.getElementById('m-tit')?.textContent ?? '';
  }).observe(document, { childList: true, subtree: true });
  const frame = () => {
    const bar = document.querySelector('#tab-gallery .filter-bar');
    if (bar && !document.getElementById('start-skeleton') && document.querySelector('#gallery .sc')) {
      const y = Math.round(bar.getBoundingClientRect().top + scrollY);
      if (window.__filterBar.at(-1) !== y) window.__filterBar.push(y);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

const CLOSE = `(() => { document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(c => c.click()); return true; })()`;

test('start on the phone in small steps', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `steps_${process.pid}`,
    phone: true,
    holding: async (db, uid) => {
      for (const [i, nr] of SETS.entries()) {
        await catalogSet(db, nr, { name: `Startset ${i + 1}`, theme: 'Startthema', year: 2024, pieces: 100 + i });
        await holdsSet(db, uid, nr);
      }
    },
    intercept: [
      { pattern: '*/v2/stats*', contains: '/v2/stats', response: STATS, delay: 1500 },
      { pattern: `*/v2/sets/${LINKED}*`, contains: `/v2/sets/${LINKED}`, delay: 1500 },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle(15_000);
  await b.tab('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });

  await t.test('set link: dialog before the collection', async () => {
    await b.evaluate(`location.hash = '#/set/${LINKED}'; true`);
    await b.tab('Page.reload');
    await until(`window.__firstCardTitle !== null && window.__firstCardTitle !== undefined`, 'first card', 300);
    assert.equal(await b.evaluate('window.__firstCardTitle'), 'Startset 1');
    await settle();
    await b.evaluate(CLOSE);
  });

  await t.test('every card of the first page', async () => {
    await b.evaluate(`location.hash = '#/sammlung'; true`);
    await b.tab('Page.reload');
    await until(`document.querySelectorAll('#gallery .sc').length === ${SETS.length}`, 'all cards', 300);
    await settle();
    assert.equal(await b.evaluate(`document.querySelectorAll('#gallery .sc').length`), SETS.length);
  });

  await t.test('figures after the cards: nothing moves', async () => {
    await b.evaluate(`location.hash = '#/sammlung'; true`);
    await b.tab('Page.reload');
    await until(
      `document.getElementById('bstat-sets')?.textContent !== '—' && !!document.querySelector('#gallery .sc')`,
      'figures',
      300,
    );
    await settle(4000);
    // The figures did wrap: otherwise this would measure nothing.
    const lines = await b.evaluate(`new Set([...document.querySelectorAll('#tab-gallery .bstat')]
      .filter(e => e.getClientRects().length).map(e => Math.round(e.getBoundingClientRect().top))).size`);
    assert.ok(lines > 1, `figures on ${lines} line(s)`);
    const positions = await b.evaluate('window.__filterBar');
    assert.ok(positions.length >= 1, 'no frame recorded');
    assert.deepEqual(positions, [positions.at(-1)], 'the filter bar moved after the first card');
  });
});
