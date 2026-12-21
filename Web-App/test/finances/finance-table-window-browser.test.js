/**
 * The finance table with 2,000 sets in Chrome: only the rows near the visible band are drawn, spacers
 * hold the rest's height, and rows, header, sort, keyboard focus, print and „Alle anzeigen“ still work.
 *
 * Counter-checks (measured 21.12.2026, each alone, bundle rebuilt):
 *   A  WINDOW_FROM = Infinity in windowed-rows.js → red: “few rows drawn” (2,000 rows)
 *   B  label() returns at once → red: “rows know their place” (no aria-rowindex)
 *   C  the beforeprint listener in windowed-rows.js removed → red: “print draws every row”
 *   D  the focus block in update() removed → red: “the focused row stays” (focus fell to <body>)
 *   E  `main .tw > .dt > thead th{position:sticky…}` removed → red: “the head stays on top”
 *   F  finShowAll() without w.showAll() → red: “Alle anzeigen draws every row”
 *   G  the scroll listener in windowed-rows.js removed → red: “the end is reachable …”, “Tab walks on past
 *      the drawn rows” (focus left the table) and “on a phone the page scrolls the window”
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

const ROWS = `[...document.querySelectorAll('[data-fin-kind="sets"] tbody tr:not(.win-spacer)')]`;
const BOX = `document.querySelector('[data-fin-kind="sets"]')`;

test('finance table with 2,000 sets draws a window', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `finwin_${process.pid}`,
    intercept: [
      { pattern: '*finance/*valuation*', contains: '/finance/valuation', response: VALUATION },
      {
        pattern: '*finance/overview*',
        contains: '/finance/overview',
        response: { ...overview(), pieces: { parts: [], figs: [] } },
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

  await t.test('the end is reachable and the head stays on top', async () => {
    await b.evaluate(`(() => { const box = ${BOX}; box.scrollTop = box.scrollHeight; return true; })()`);
    await settle();
    const m = await settled(`(() => { const rows = ${ROWS}; const last = rows.at(-1);
      const box = ${BOX}.getBoundingClientRect(), th = ${BOX}.querySelector('thead th').getBoundingClientRect();
      return { rows: rows.length, last: last.querySelector('.number-small').textContent,
        index: last.getAttribute('aria-rowindex'), visible: last.getBoundingClientRect().top < box.bottom,
        head: Math.round(th.top - box.top) }; })()`);
    assert.equal(m.last, `${20000 + N - 1}-1`);
    assert.equal(m.index, String(N + 1));
    assert.ok(m.visible, 'the last row is in view');
    assert.ok(m.rows < 120, `rows drawn at the end: ${m.rows}`);
    assert.equal(m.head, 0, 'the head stays on top');
  });

  await t.test('the focused row stays', async () => {
    await b.evaluate(`(() => { const box = ${BOX}; box.scrollTop = 0; return true; })()`);
    await settle();
    await settled(`${ROWS}[5].querySelector('button').focus(); true`);
    await b.evaluate(`${BOX}.scrollTop = 4000; true`);
    await settle();
    const m =
      await settled(`({ tag: document.activeElement.tagName, row: document.activeElement.closest('tr')?.dataset.win,
      drawn: ${ROWS}.length })`);
    assert.deepEqual({ tag: m.tag, row: m.row }, { tag: 'BUTTON', row: '5' });
    assert.ok(m.drawn < 200, `rows drawn: ${m.drawn}`);
  });

  await t.test('Tab walks on past the drawn rows', async () => {
    await b.evaluate(`(() => { const box = ${BOX}; box.scrollTop = 0; return true; })()`);
    await settle();
    await settled(`${ROWS}[0].querySelector('button').focus(); true`);
    for (let i = 0; i < 80; i++) {
      await taste(b, 'Tab', 9);
      await settled('true');
    }
    const m = await settled(`document.activeElement.closest('tr')?.dataset.win ?? 'outside'`);
    assert.equal(m, '80');
  });

  await t.test('sort sorts all rows', async () => {
    await b.evaluate(`document.querySelector('[data-click="finSort"][data-arg="name"]').click(); true`);
    await settle();
    await b.evaluate(`document.querySelector('[data-click="finSort"][data-arg="name"]').click(); true`);
    await settle();
    const m = await settled(`${ROWS}[0].querySelector('.number-small').textContent`);
    assert.equal(m, `${20000 + N - 1}-1`, 'descending by name: the last set first');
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
    await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`);
    await settle();
    await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`);
    await settle();
    const m = await settled(`({ rows: ${ROWS}.length, last: ${ROWS}.at(-1).querySelector('.number-small').textContent,
      inView: ${ROWS}.at(-1).getBoundingClientRect().bottom <= innerHeight })`);
    assert.equal(m.last, '20000-1', 'the last row of the sorted list');
    assert.ok(m.inView, 'the last row is in view');
    assert.ok(m.rows < 200, `rows drawn: ${m.rows}`);
    await size(b, 1280, false, 900);
    await settle();
  });

  await t.test('Alle anzeigen draws every row', async () => {
    await b.evaluate(`document.querySelector('[data-click="finShowAll"]').click(); true`);
    await settle();
    const m = await settled(`({ n: ${ROWS}.length, spacers: document.querySelectorAll('#fin-tbl .win-spacer').length,
      button: !!document.getElementById('fin-more-rows') })`);
    assert.deepEqual(m, { n: N, spacers: 0, button: false }, 'Alle anzeigen draws every row');
  });
});
