/**
 * The finance table with 2,000 sets in Chrome: only the rows near the visible band are drawn, spacers
 * hold the rest's height, and rows, header, sort, keyboard focus and print still work.
 * The page alone scrolls: no table of the finances is a scroll box of its own, and the head sticks below the bars.
 *
 * Counter-checks (measured 21.12.2026, each alone, bundle rebuilt):
 *   A  WINDOW_FROM = Infinity in windowed-rows.js → red: “few rows drawn” (2,000 rows)
 *   B  label() returns at once → red: “rows know their place” (no aria-rowindex)
 *   C  the beforeprint listener in windowed-rows.js removed → red: “print draws every row”
 *   D  the focus block in update() removed → red: “the focused row stays” (focus fell to <body>)
 *   E  both sticky rules (`thead th{position:sticky…}` below `main .tw`) removed → red: “… the head stays below the
 *      bars”
 *   F  `main .tw{max-height:80vh;overflow:auto!important}` added to styles.css → red: “only the page scrolls”
 *   G  measureBars() counts a bar that is position:static → red: “the head sticks at the top where a design …”
 *   H  afterSort() without scrollIntoView() → red: “sort sorts all rows and shows the first”
 *   G  the scroll listener in windowed-rows.js removed → red: “the end is reachable …”, “Tab walks on past
 *      the drawn rows” (focus left the table) and “on a phone the page scrolls the window”
 *   I  measure() without `w.known[u] = h` and without `if (w.estimated && w.from > 0) return;` → red: “the list
 *      stands still after a jump” (the screen changed between several places for ever)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { overview } = require('../helpers/overview');
const { size, taste } = require('../helpers/browser-steps');

const N = 2000;
const SETS = Array.from({ length: N }, (_, i) => ({
  set_number: `${20000 + i}-1`,
  name: `Probe ${String(i).padStart(4, '0')}`,
  quantity: 1,
  purchase_price: 10,
  purchase_total: 10,
  avg_price: 12 + (i % 7),
  value_total: 12 + (i % 7),
  pnl_percent: 20,
  from_cache: true,
  is_fallback: false,
  no_price: false,
  mixed: false,
  acquisitions: /** @type {unknown[]} */ ([]),
}));
const VALUATION = {
  success: true,
  currency: 'EUR',
  condition: 'N',
  value_total: 30000,
  foreign_currency_purchases: 0,
  totals: { min: '0', avg: '30000', max: '0', qty_avg: '30000' },
  sets: SETS,
};

const PARTS = Array.from({ length: 200 }, (_, i) => ({
  part_number: `p${i}`,
  part_name: `Part ${i}`,
  color_name: '',
  quantity: 1,
  acquisitions: /** @type {unknown[]} */ ([]),
}));

const ROWS = `[...document.querySelectorAll('[data-fin-kind="sets"] tbody tr:not(.win-spacer)')]`;
const BOX = `document.querySelector('[data-fin-kind="sets"]')`;
/** Scrolls the page until the sets table's lower end stands at the bottom of the screen, above a bar there. */
const TO_END = `(() => { const nav = document.querySelector('nav').getBoundingClientRect();
  const free = nav.top > innerHeight / 2 ? nav.top : innerHeight;
  scrollBy({ top: ${BOX}.querySelector('tbody').getBoundingClientRect().bottom - free, behavior: 'instant' }); return true; })()`;

test('finance table with 2,000 sets draws a window', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `finwin_${process.pid}`,
    allDesigns: true,
    intercept: [
      { pattern: '*finance/*valuation*', contains: '/finance/valuation', response: VALUATION },
      {
        pattern: '*finance/overview*',
        contains: '/finance/overview',
        response: { ...overview(), pieces: { parts: PARTS, figs: [] } },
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
  await b.evaluate(`location.hash = '#/finanzen'; true`);
  await until(`${ROWS}.length > 0`, 'Sets in the finance table');
  await settle();
  /** @param {string} expr */
  const settled = async expr => {
    await b.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    return b.evaluate(expr);
  };

  await t.test('few rows drawn', async () => {
    const m = await settled(`({ rows: ${ROWS}.length, nodes: document.querySelectorAll('#fin-tbl *').length })`);
    assert.ok(m.rows > 10 && m.rows < 120, `rows drawn: ${m.rows}`);
    assert.ok(m.nodes < 6000, `nodes: ${m.nodes}`);
  });

  await t.test('rows know their place', async () => {
    const m = await settled(`({ count: ${BOX}.querySelector('table').getAttribute('aria-rowcount'),
      first: ${ROWS}[0].getAttribute('aria-rowindex'), head: ${BOX}.querySelector('thead tr').getAttribute('aria-rowindex') })`);
    assert.deepEqual(m, { count: String(N + 2), first: '2', head: '1' });
  });

  await t.test('only the page scrolls', async () => {
    for (const width of [1280, 1000, 700]) {
      await size(b, width, false, 900);
      await settle();
      const m = await settled(`({ tables: document.querySelectorAll('#fin-tbl .tw').length,
        boxes: [...document.querySelectorAll('#fin-tbl .tw')].filter(e => getComputedStyle(e).overflowY !== 'visible'
          && e.scrollHeight > e.clientHeight + 1).length,
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
      assert.ok(m.tables >= 2, `tables at ${width}: ${m.tables}`);
      assert.equal(m.boxes, 0, `tables with a scrollbar of their own at ${width}`);
      assert.ok(m.sideways <= 0, `the page scrolls sideways by ${m.sideways} at ${width}`);
    }
    await size(b, 1280, false, 900);
    await settle();
  });

  await t.test('the end is reachable and the head stays below the bars', async () => {
    // Twice: the rows drawn on the way replace the estimated heights.
    for (let i = 0; i < 2; i++) {
      await b.evaluate(TO_END);
      await settle();
    }
    const m = await settled(`(() => { const rows = ${ROWS}; const last = rows.at(-1);
      const th = ${BOX}.querySelector('thead th').getBoundingClientRect();
      const bars = document.querySelector('nav').getBoundingClientRect().bottom;
      const shown = document.elementFromPoint(th.left + 4, th.top + th.height / 2);
      return { rows: rows.length, last: last.querySelector('.number-small').textContent,
        index: last.getAttribute('aria-rowindex'), visible: last.getBoundingClientRect().bottom <= innerHeight + 1,
        gap: Math.abs(th.top - bars), onTop: !!shown?.closest('thead') }; })()`);
    assert.equal(m.last, `${20000 + N - 1}-1`);
    assert.equal(m.index, String(N + 1));
    assert.ok(m.visible, 'the last row is in view');
    assert.ok(m.rows < 120, `rows drawn at the end: ${m.rows}`);
    assert.ok(m.gap <= 1, `the head stands ${m.gap} px off the bars`);
    assert.ok(m.onTop, 'the rows cover the head');
  });

  await t.test('the head sticks at the top where a design lets the bars go', async () => {
    await b.evaluate(`document.documentElement.dataset.theme = 'brick'; true`);
    await settle();
    await b.evaluate(`scrollBy({ top: -600, behavior: 'instant' }); true`);
    const gap = await settled(`${BOX}.querySelector('thead th').getBoundingClientRect().top`);
    assert.ok(Math.abs(gap) <= 1, `the head stands at ${gap} px`);
    await b.evaluate(`document.documentElement.removeAttribute('data-theme'); true`);
    await settle();
  });

  await t.test('the focused row stays', async () => {
    await b.evaluate(`scrollTo({ top: 0, behavior: 'instant' }); true`);
    await settle();
    await settled(`${ROWS}[5].querySelector('button').focus(); true`);
    await b.evaluate(`scrollBy({ top: 4000, behavior: 'instant' }); true`);
    await settle();
    const m =
      await settled(`({ tag: document.activeElement.tagName, row: document.activeElement.closest('tr')?.dataset.win,
      drawn: ${ROWS}.length })`);
    assert.deepEqual({ tag: m.tag, row: m.row }, { tag: 'BUTTON', row: '5' });
    assert.ok(m.drawn < 200, `rows drawn: ${m.drawn}`);
  });

  await t.test('Tab walks on past the drawn rows', async () => {
    await b.evaluate(`scrollTo({ top: 0, behavior: 'instant' }); true`);
    await settle();
    await settled(`${ROWS}[0].querySelector('button').focus(); true`);
    for (let i = 0; i < 80; i++) {
      await taste(b, 'Tab', 9);
      await settled('true');
    }
    const m = await settled(`document.activeElement.closest('tr')?.dataset.win ?? 'outside'`);
    assert.equal(m, '80');
  });

  await t.test('sort sorts all rows and shows the first', async () => {
    await b.evaluate(`document.querySelector('[data-click="finSort"][data-arg="name"]').click(); true`);
    await settle();
    await b.evaluate(`document.querySelector('[data-click="finSort"][data-arg="name"]').click(); true`);
    await settle();
    const m = await settled(`${ROWS}[0].querySelector('.number-small').textContent`);
    assert.equal(m, `${20000 + N - 1}-1`, 'descending by name: the last set first');
    const top = await settled(`${ROWS}[0].getBoundingClientRect().top`);
    assert.ok(top > 0 && top < 900, `the first row stands at ${top}`);
  });

  await t.test('print draws every row', async () => {
    const m = await b.evaluate(`(() => { dispatchEvent(new Event('beforeprint')); const n = ${ROWS}.length;
      const spacers = [...document.querySelectorAll('#fin-tbl .win-spacer')].filter(s => !s.hidden).length;
      dispatchEvent(new Event('afterprint')); return { n, spacers }; })()`);
    assert.deepEqual(m, { n: N, spacers: 0 }, 'print draws every row');
    await settle();
    assert.ok((await settled(`${ROWS}.length`)) < 200, 'after print the window again');
  });

  await t.test('on a phone the page scrolls the window', async () => {
    await size(b, 390, true);
    await settle();
    await b.evaluate(TO_END);
    await settle();
    await b.evaluate(TO_END);
    await settle();
    const m = await settled(`({ rows: ${ROWS}.length, last: ${ROWS}.at(-1).querySelector('.number-small').textContent,
      inView: ${ROWS}.at(-1).getBoundingClientRect().bottom <= innerHeight })`);
    assert.equal(m.last, '20000-1', 'the last row of the sorted list');
    assert.ok(m.inView, 'the last row is in view');
    assert.ok(m.rows < 200, `rows drawn: ${m.rows}`);
    await size(b, 1280, false, 900);
    await settle();
  });

  await t.test('the list stands still after a jump, with rows of different heights', async () => {
    await b.evaluate(`(() => { const sheet = [...document.styleSheets].find(x => x.cssRules.length > 50);
      sheet.insertRule('[data-fin-kind="sets"] tr[data-win$="1"] td, [data-fin-kind="sets"] tr[data-win$="2"] td, '
        + '[data-fin-kind="sets"] tr[data-win$="13"] td, [data-fin-kind="sets"] tr[data-win$="17"] td{height:90px}',
        sheet.cssRules.length); return true; })()`);
    for (const part of [0.35, 0.5, 0.65, 0.9]) {
      const m = await b.evaluate(`(async () => {
        const frames = async n => { for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)); };
        const place = () => { const r = ${ROWS}.find(e => e.getBoundingClientRect().bottom > 200);
          return r ? r.dataset.win + '@' + Math.round(r.getBoundingClientRect().top) : 'no row'; };
        scrollTo({ top: 0, behavior: 'instant' }); await frames(10);
        for (let i = 1; i <= 8; i++) {
          const body = ${BOX}.querySelector('tbody').getBoundingClientRect();
          scrollTo({ top: body.top + scrollY + body.height * ${part} * i / 8, behavior: 'instant' }); await frames(2);
        }
        await frames(40);
        const places = new Set(); for (let i = 0; i < 30; i++) { await frames(1); places.add(place()); }
        return [...places]; })()`);
      assert.equal(m.length, 1, `the screen changes at ${part}: ${m.join(', ')}`);
      assert.ok(!m.includes('no row'), `an empty screen at ${part}`);
    }
  });
});
