/**
 * 2,000 minifigures and 2,000 parts in Chrome, each as two server pages of 1,000: the figure tiles and
 * the parts table are drawn as a window (components/windowed-rows.js), the second page joins it, the
 * last entry is reachable, and rows drawn late still get their column labels.
 *
 * Counter-checks (measured 21.12.2026, each alone, bundle rebuilt):
 *   A  WINDOW_FROM = Infinity in windowed-rows.js → red: “few figure tiles drawn”, “few parts rows drawn”
 *   B  appendFigs() without w.grow() → red: “the second page of figures joins the window”
 *   C  appendParts() without partsState.window.grow() → red: “the last part is reachable …”
 *   D  insert() without window.__bimLabelTables → red: “… late rows carry their labels”
 *   E  loadPartsPage() frees `loading` again on a dropped response → red in 2 of 3 runs: “the last part is
 *      reachable …” (aria-rowcount 3001: the view switch loads twice, the sentinel fetched page 1 again)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { size } = require('../helpers/browser-steps');

const N = 2000;
const HALF = N / 2;
/** @param {number} from */
const figs = from =>
  Array.from({ length: HALF }, (_, i) => ({
    fig_number: `fig-${String(from + i).padStart(6, '0')}`,
    fig_name: `Figur ${from + i}`,
    quantity: 1,
    total_quantity: 1,
    source: 'set',
  }));
/** @param {number} from */
const parts = from =>
  Array.from({ length: HALF }, (_, i) => ({
    part_number: `p${from + i}`,
    part_name: `Teil ${from + i}`,
    color_id: 5,
    color_name: 'Red',
    total_quantity: 1,
  }));

const TILES = `[...document.querySelectorAll('#figs-list .parts-grid > .part-card')]`;
const ROWS = `[...document.querySelectorAll('#parts-main tbody tr:not(.win-spacer)')]`;

test('minifigures and parts with 2,000 entries draw a window', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `pfwin_${process.pid}`,
    intercept: [
      {
        pattern: '*v2/minifigs?*',
        contains: 'cursor=f2&page_size=60',
        response: { success: true, figs: figs(HALF), total: N, next_cursor: null },
      },
      {
        pattern: '*v2/minifigs?*',
        contains: 'cursor=&page_size=60',
        response: { success: true, figs: figs(0), total: N, next_cursor: 'f2' },
      },
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=p2&page_size=100',
        response: { success: true, parts: parts(HALF), total: N, next_cursor: null },
      },
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=&page_size=100',
        response: { success: true, parts: parts(0), total: N, next_cursor: 'p2' },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await size(b, 1280, false, 900);
  await settle();
  /** @param {string} expr */
  const settled = async expr => {
    await b.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    return b.evaluate(expr);
  };
  /** Scrolls the page and `box` to the end until `done` holds: each step may load a page or draw rows.
   * @param {string} done @param {string} [box] */
  const toEnd = async (done, box = 'null') => {
    for (let i = 0; i < 20 && !(await settled(done)); i++) {
      await b.evaluate(`(() => { const box = ${box}; if (box) box.scrollTop = box.scrollHeight;
        scrollTo(0, document.documentElement.scrollHeight); return true; })()`);
      await settle();
    }
  };

  await t.test('few figure tiles drawn', async () => {
    await b.evaluate(`location.hash = '#/minifiguren'; scrollTo(0, 0); true`);
    await until(`${TILES}.length > 0`, 'figure tiles');
    await settle();
    const n = await settled(`${TILES}.length`);
    assert.ok(n > 10 && n < 200, `tiles drawn: ${n}`);
  });

  await t.test('the second page of figures joins the window', async () => {
    await toEnd(`${TILES}.at(-1)?.dataset.arg2 === 'fig-${String(N - 1).padStart(6, '0')}'`);
    const m = await settled(`(() => { const t = ${TILES}; const last = t.at(-1);
      return { tiles: t.length, last: last.dataset.arg2, inView: last.getBoundingClientRect().top < innerHeight }; })()`);
    assert.equal(m.last, `fig-${String(N - 1).padStart(6, '0')}`);
    assert.ok(m.inView, 'the last tile is in view');
    assert.ok(m.tiles < 200, `tiles drawn: ${m.tiles}`);
  });

  await t.test('few parts rows drawn', async () => {
    await b.evaluate(`location.hash = '#/teile'; scrollTo(0, 0); true`);
    await until(`document.querySelectorAll('#parts-main .part-card').length > 0`, 'parts tiles');
    await b.evaluate(
      `document.querySelector('[data-click="chooseView"][data-arg="parts-view"][data-arg2="table"]').click(); true`,
    );
    await until(`${ROWS}.length > 0`, 'parts rows');
    await settle();
    const m = await settled(
      `({ rows: ${ROWS}.length, count: document.querySelector('#parts-main table').getAttribute('aria-rowcount') })`,
    );
    assert.ok(m.rows > 10 && m.rows < 200, `rows drawn: ${m.rows}`);
  });

  await t.test('the last part is reachable and late rows carry their labels', async () => {
    await toEnd(`!!${ROWS}.at(-1)?.textContent.includes('p${N - 1}')`, `document.querySelector('#parts-main .tw')`);
    const m = await settled(`(() => { const r = ${ROWS}; const last = r.at(-1);
      return { rows: r.length, last: last.textContent.includes('p${N - 1}'), count: document.querySelector('#parts-main table').getAttribute('aria-rowcount'),
        labelled: last.cells[1].hasAttribute('data-label') }; })()`);
    assert.deepEqual(m, { rows: m.rows, last: true, count: String(N + 1), labelled: true });
    assert.ok(m.rows < 200, `rows drawn: ${m.rows}`);
    await b.evaluate(
      `document.querySelector('[data-click="chooseView"][data-arg="parts-view"][data-arg2="grid"]').click(); true`,
    );
    await settle();
  });
});
