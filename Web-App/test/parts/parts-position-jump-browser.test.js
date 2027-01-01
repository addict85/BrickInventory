/**
 * The parts list of 3,000 parts in Chrome, as three cursor pages of 1,000 (views/parts/parts.js): it names
 * where the screen stands («1–24 von 3’000»), draws at most 300 entries even on a very tall screen
 * (windowed-rows.js MAX_DRAWN), jumps to a colour group of the page not loaded yet (parts-jump.js) and keeps
 * the reader's place after a detail and «back» as after a visit to another tab.
 *
 * Counter-checks (measured, patches under test-counterchecks/):
 *   A  `onRange: partsInView` dropped from the windowRows() spec → red: “the position names the range …”
 *   B  cappedRows() returns the band unchanged (no MAX_DRAWN) → red: “at most 300 entries on a tall screen”
 *   C  jumpTo() without the loop over list.more() → red: “the jump loads the colour's page …” (toast
 *      “Keine Teile …” instead of the group)
 *   D  openParts() always calls loadBothLists() → red: “back from a detail and from another tab …” (the
 *      list loaded again)
 *   E  the pager's cursor not taken from next_cursor (list-pager.js) → red: “the jump …” (the second page never asked)
 *   F  inView() without the gap between rows → red: “back from a detail and from another tab …” (the row
 *      above, already behind the bar, comes out again)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { size } = require('../helpers/browser-steps');

const N = 3000;
const PAGE = 1000;
const GROUP = 20;
const all = Array.from({ length: N }, (_, i) => ({
  part_number: `p${i}`,
  part_name: `Teil ${i}`,
  color_id: Math.floor(i / GROUP) + 1,
  color_name: `Farbton ${String(Math.floor(i / GROUP)).padStart(3, '0')}`,
  color_hex: '#c00000',
  total_quantity: 1,
}));
const colors = [...new Set(all.map(p => p.color_name))].map(c => ({ color_name: c, unique_parts: GROUP }));
/** A colour that only the third page holds: the second follows the first by itself (parts.js loadPartsPage). */
const LATE = /** @type {string} */ (all[2 * PAGE + 10 * GROUP]?.color_name);

const CARDS = `[...document.querySelectorAll('#parts-main .parts-list .part-card')]`;
/** Where the sticky header and the tab bar under it end. */
const EDGE = `(() => { const nav = document.querySelector('nav').getBoundingClientRect();
  return Math.max(document.querySelector('header').getBoundingClientRect().bottom, nav.top < 200 ? nav.bottom : 0); })()`;
/** The first card in view below them. */
const FIRST_IN_VIEW = `(() => { const top = ${EDGE};
  return ${CARDS}.find(c => c.getBoundingClientRect().bottom > top + 1)?.dataset.arg2 ?? null; })()`;

test("parts list: position, bounded window, colour jump and the reader's place", {
  concurrency: 1,
  timeout: 300_000,
}, async t => {
  const app = await startApp(t, {
    name: `ppos_${process.pid}`,
    intercept: [
      { pattern: '*v2/parts/colors*', contains: '/v2/parts/colors', response: { success: true, colors } },
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=p3',
        response: { success: true, parts: all.slice(2 * PAGE), total: N, next_cursor: null },
      },
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=p2',
        response: { success: true, parts: all.slice(PAGE, 2 * PAGE), total: N, next_cursor: 'p3' },
      },
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=&',
        response: { success: true, parts: all.slice(0, PAGE), total: N, next_cursor: 'p2' },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await size(b, 1280, false, 900);
  await b.evaluate(`localStorage.removeItem('bim_parts_order'); true`);
  /** @param {string} expr */
  const settled = async expr => {
    await b.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    return b.evaluate(expr);
  };
  const position = `document.getElementById('parts-position')?.hidden ? null : document.getElementById('parts-position')?.textContent`;

  await t.test('the position names the range of the whole list', async () => {
    await b.evaluate(`location.hash = '#/teile'; scrollTo(0, 0); true`);
    await until(`${CARDS}.length > 0`, 'parts tiles');
    await settle();
    const top = await settled(position);
    assert.match(String(top), /^1–\d+ von 3\D?000$/, `at the top: ${top}`);
    await b.evaluate(`scrollBy(0, 4 * innerHeight); true`);
    await settle();
    const lower = await settled(position);
    const m = /^([\d\D]+?)–/.exec(String(lower));
    assert.ok(m && Number(String(m[1]).replace(/\D/g, '')) > 1, `further down: ${lower}`);
  });

  // Before the tall screen: that one reaches the end of the loaded pages and loads the next.
  await t.test("the jump loads the colour's page and shows its group", async () => {
    await until(`[...document.querySelectorAll('#parts-jump option')].length > 2`, 'the colours of the jump');
    await b.evaluate(`(() => { const s = document.getElementById('parts-jump'); s.value = ${JSON.stringify(LATE)};
      s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await until(
      `(() => { const h = [...document.querySelectorAll('#parts-main .group-hd')].find(h =>
        h.querySelector('.group-title').textContent.trim() === ${JSON.stringify(LATE)});
        if (!h) return false; const r = h.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()`,
      'the group of the late colour in view',
    );
  });

  await t.test('at most 300 entries on a tall screen', async () => {
    await b.evaluate(
      `document.querySelector('[data-click="chooseView"][data-arg="parts-view"][data-arg2="table"]').click(); true`,
    );
    await until(`!!document.querySelector('#parts-main tbody tr[data-win]')`, 'the parts table');
    await size(b, 1280, false, 24000);
    for (const at of [0, 0.5]) {
      await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight * ${at}); true`);
      await settle();
      const drawn = await settled(`document.querySelectorAll('#parts-main tbody tr[data-win]').length`);
      assert.ok(drawn > 50 && drawn <= 300, `${drawn} rows drawn at ${at * 100} %`);
    }
    await size(b, 1280, false, 900);
    await b.evaluate(
      `document.querySelector('[data-click="chooseView"][data-arg="parts-view"][data-arg2="grid"]').click(); scrollTo(0, 0); true`,
    );
    await until(`${CARDS}.length > 0`, 'the tiles again');
    await settle();
  });

  await t.test('back from a detail and from another tab, the place stays', async () => {
    await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight / 3); true`);
    await settle();
    // The hardest place: the first row of a group just behind the bar, only the gap below it in view.
    await b.evaluate(`(() => { const edge = ${EDGE};
      const card = ${CARDS}.find(c => c.getBoundingClientRect().top > edge && Number(c.dataset.arg2.slice(1)) % ${GROUP} === 0);
      scrollBy(0, card.getBoundingClientRect().bottom + 6 - edge); return true; })()`);
    await settle();
    const before = await settled(FIRST_IN_VIEW);
    assert.ok(before, 'a card in view');
    await b.evaluate(`document.querySelector('#parts-main .part-card[data-arg2="${before}"]').click(); true`);
    await until(`document.getElementById('setitem-modal')?.classList.contains('open')`, 'the part detail');
    await b.evaluate(`history.back(); true`);
    await until(`!document.getElementById('setitem-modal')?.classList.contains('open')`, 'the detail closed');
    await settle();
    assert.equal(await settled(FIRST_IN_VIEW), before, 'after the detail');
    const fetched = `performance.getEntriesByType('resource').filter(e => e.name.includes('/v2/parts?')).length`;
    const pagesBefore = await b.evaluate(fetched);
    await b.evaluate(`location.hash = '#/sammlung'; true`);
    await until(`document.getElementById('tab-gallery')?.classList.contains('active')`, 'the collection');
    await settle();
    await b.evaluate(`history.back(); true`);
    await until(`document.getElementById('tab-parts')?.classList.contains('active')`, 'the parts again');
    await settle();
    // Nothing changed meanwhile: the list stays as it was instead of loading again from its top.
    assert.equal(await b.evaluate(fetched), pagesBefore, 'after another tab the list loaded again');
    assert.equal(await settled(FIRST_IN_VIEW), before, 'after another tab');
  });
});
