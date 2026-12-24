/**
 * A collection of 2,000 sets in Chrome, as two server pages of 1,000: the tiles and the list rows are
 * drawn as a window (components/windowed-rows.js), the second page joins it, the last set is reachable
 * and print gets every tile.
 *
 * Counter-checks (measured 21.12.2026, each alone, bundle rebuilt):
 *   A  renderGallery() with WINDOW_FROM = Infinity → red: “few tiles drawn” (1,000 tiles)
 *   B  appendGallery() without w.grow() → red: “the second page joins the window” (stays at 1,000)
 *   C  label() returns at once → red: “the list rows know their place”
 *   D  the beforeprint listener removed → red: “print draws every tile”
 *   E  (24.12.) window-rows-geometry.js stepped() returns the band uncut → red: “tiles arrive a screen first, then in
 *      steps” (the buffered pass drew all its tiles in one frame)
 *   F  (24.12.) windowed-rows.js plan(): a new column count draws FIRST entries again → red: “tiles arrive a screen
 *      first, then in steps” (the first frame jumped to 40 tiles)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { size } = require('../helpers/browser-steps');

const N = 2000;
/** @param {number} from */
const page = from =>
  Array.from({ length: N / 2 }, (_, i) => ({
    set_number: `${30000 + from + i}-1`,
    name: `Fenster ${from + i}`,
    quantity: 1,
  }));

const TILES = `document.querySelectorAll('#gallery .sgrid > .sc')`;
const ROWS = `document.querySelectorAll('#gallery tbody tr:not(.win-spacer)')`;

test('a collection of 2,000 sets draws a window', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `galwin_${process.pid}`,
    intercept: [
      {
        pattern: '*v2/sets?*',
        contains: 'cursor=c2',
        response: { success: true, sets: page(N / 2), count: N / 2, total: N, next_cursor: null },
      },
      {
        pattern: '*v2/sets?*',
        contains: '/v2/sets?',
        response: { success: true, sets: page(0), count: N / 2, total: N, next_cursor: 'c2', themes: [] },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await size(b, 1280, false, 900);
  await b.evaluate(`localStorage.removeItem('bim_gallery_view'); scrollTo(0, 0); true`);
  await settle();
  /** @param {string} expr */
  const settled = async expr => {
    await b.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    return b.evaluate(expr);
  };

  await t.test('few tiles drawn', async () => {
    await until(`${TILES}.length > 0`, 'tiles');
    await settle();
    const m = await settled(`({ tiles: ${TILES}.length, nodes: document.querySelectorAll('#gallery *').length })`);
    assert.ok(m.tiles > 10 && m.tiles < 200, `tiles drawn: ${m.tiles}`);
    assert.ok(m.nodes < 8000, `nodes: ${m.nodes}`);
  });

  await t.test('the second page joins the window and the last set is reachable', async () => {
    const done = `${TILES}[${TILES}.length - 1]?.dataset.arg === '${30000 + N - 1}-1'`;
    for (let i = 0; i < 20 && !(await settled(done)); i++) {
      await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`);
      await settle();
    }
    const m = await settled(`(() => { const t = [...${TILES}]; const last = t.at(-1);
      return { tiles: t.length, last: last.dataset.arg, inView: last.getBoundingClientRect().top < innerHeight }; })()`);
    assert.equal(m.last, `${30000 + N - 1}-1`);
    assert.ok(m.inView, 'the last tile is in view');
    assert.ok(m.tiles < 200, `tiles drawn: ${m.tiles}`);
  });

  await t.test('print draws every tile', async () => {
    const n = await b.evaluate(`(() => { dispatchEvent(new Event('beforeprint')); const n = ${TILES}.length;
      dispatchEvent(new Event('afterprint')); return n; })()`);
    assert.equal(n, N, 'print draws every tile');
  });

  await t.test('the list rows know their place', async () => {
    await b.evaluate(`scrollTo(0, 0); document.getElementById('vl').click(); true`);
    await until(`${ROWS}.length > 0`, 'list rows');
    await settle();
    const m =
      await settled(`({ rows: ${ROWS}.length, count: document.querySelector('#gallery table').getAttribute('aria-rowcount'),
      first: ${ROWS}[0].getAttribute('aria-rowindex') })`);
    assert.ok(m.rows < 200, `rows drawn: ${m.rows}`);
    assert.deepEqual({ count: m.count, first: m.first }, { count: String(N + 1), first: '2' });
    await b.evaluate(`localStorage.removeItem('bim_gallery_view'); true`);
  });

  // A frame that lays out many tiles is a long task on a phone: the first frame draws about a screen, the
  // buffer follows a row step per frame until it holds its forty, and no tile is drawn only to go again.
  await t.test('tiles arrive a screen first, then in steps', async () => {
    await b.evaluate(`(() => {
      window.__tilesPerFrame = [];
      window.__tilesInserted = 0;
      new MutationObserver(records => {
        for (const r of records) for (const n of r.addedNodes) if (n instanceof Element && n.matches('.sc')) window.__tilesInserted++;
      }).observe(document.getElementById('gallery'), { childList: true, subtree: true });
      const frame = () => { window.__tilesPerFrame.push(${TILES}.length); if (window.__tilesPerFrame.length < 120) requestAnimationFrame(frame); };
      requestAnimationFrame(() => { document.getElementById('vg').click(); requestAnimationFrame(frame); });
      return true;
    })()`);
    await until(`window.__tilesPerFrame.length >= 120`, 'frames recorded');
    /** @type {{ counts: number[], inserted: number, cols: number }} */
    const m = await b.evaluate(`({ counts: window.__tilesPerFrame, inserted: window.__tilesInserted,
      cols: getComputedStyle(document.querySelector('#gallery .sgrid')).gridTemplateColumns.split(' ').length })`);
    const counts = m.counts.filter(n => n > 0);
    const jumps = counts.slice(1).map((n, i) => n - (counts[i] ?? 0));
    // A step of 16 entries ends at the end of its row.
    const step = 16 + m.cols - 1;
    assert.ok((counts[0] ?? 0) <= step, `first frame: ${counts[0]} tiles (${m.cols} columns)`);
    assert.ok(Math.max(...jumps) <= step, `tiles added per frame: ${jumps.filter(Boolean).join(', ')}`);
    assert.ok((counts.at(-1) ?? 0) >= 40, `tiles in the end: ${counts.at(-1)}`);
    assert.equal(m.inserted, counts.at(-1), 'tiles drawn in all');
  });
});
