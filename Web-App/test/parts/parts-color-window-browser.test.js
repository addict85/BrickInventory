/**
 * 2,000 parts in about 120 colour groups of mixed size, in Chrome, as two server pages of 1,000 (one group
 * runs across the page boundary): the default order by colour is drawn as a window
 * (components/windowed-rows.js) with full-width colour headers, the headers name the right colour and the
 * whole group's count, the last part is reachable (by scrolling and by End), print gets every part, and the
 * phone layout holds.
 *
 * Counter-checks (measured 22.12.2026, each alone, bundle rebuilt):
 *   A  WINDOW_FROM = Infinity in windowed-rows.js → red: “few parts drawn” (2,000 cards, 26,475 nodes), “the last
 *      part is reachable …”, “on a phone …”
 *   B  layout() ignores fullWidth (every entry a tile) → red: “a card keeps its place while the window moves”
 *   C  appendParts() without `last.n += g.parts.length` → red: “… the headers name colour and the whole group”
 *   D  appendParts() without partsState.window.grow() → red: “the last part is reachable …”, “print …”, “on a phone …”
 *   E  the beforeprint listener removed → red: “print draws every part and header”
 *   F  vertical() in js/core/roving-grid.js steps by index (i ± 1) → red: “ArrowDown walks line by line …”
 *   G  '.parts-list' not in GRID of js/core/roving-grid.js → red: same place (every tile a tab stop)
 *   H  move() without the 'bim:grid-edge' event → red: “End reaches the last part, …” (stops at the last drawn)
 *   I  the keydown listener again returns on any Ctrl → red: same place (Ctrl+Home leaves the focus at the end)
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
const SIZES = [1, 4, 9, 2, 25, 13, 6, 70, 3, 40];
/** Every part with its colour group; the sizes vary so that rows end half full. */
const all = (() => {
  const out = [];
  for (let g = 0; out.length < N; g++)
    for (let k = 0; k < /** @type {number} */ (SIZES[g % SIZES.length]) && out.length < N; k++)
      out.push({
        part_number: `p${out.length}`,
        part_name: `Teil ${out.length}`,
        color_id: g + 1,
        color_name: `Farbton ${g}`,
        color_hex: g % 2 ? '#c00000' : '#0000c0',
        total_quantity: 1,
      });
  return out;
})();
const groupSize = /** @type {Record<string, number>} */ ({});
for (const p of all) groupSize[p.color_name] = (groupSize[p.color_name] ?? 0) + 1;
const across = /** @type {string} */ (all[HALF - 1]?.color_name);

const key = (/** @type {string} */ k, code = k, vk = 0) => ({ key: k, code, windowsVirtualKeyCode: vk, modifiers: 0 });
const CARDS = `[...document.querySelectorAll('#parts-main .parts-list .part-card')]`;
/** Drawn headers and cards in order: each card's colour and the header above it, the header's count. */
const CHECK = `(() => {
  let head = null; const wrong = []; const counts = {};
  for (const el of document.querySelector('#parts-main .parts-list').children) {
    if (el.classList.contains('group-hd')) {
      head = el.querySelector('.group-title').textContent.trim();
      counts[head] = el.querySelector('.group-sub').textContent.trim();
    } else if (el.classList.contains('part-card')) {
      const color = el.querySelector('.part-color').textContent.trim();
      if (head !== null && color !== head) wrong.push(el.dataset.arg2 + ':' + color + '≠' + head);
    }
  }
  return { wrong: wrong.slice(0, 5), counts };
})()`;

test('parts grouped by colour with 2,000 entries draw a window', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `pcwin_${process.pid}`,
    intercept: [
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=p2&page_size=100',
        response: { success: true, parts: all.slice(HALF), total: N, next_cursor: null },
      },
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=&page_size=100',
        response: { success: true, parts: all.slice(0, HALF), total: N, next_cursor: 'p2' },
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
  await settle();
  /** @param {string} expr */
  const settled = async expr => {
    await b.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    return b.evaluate(expr);
  };
  /** Scrolls to the end until `done` holds: each step may load a page or draw rows. @param {string} done */
  const toEnd = async done => {
    for (let i = 0; i < 25 && !(await settled(done)); i++) {
      await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`);
      await settle();
    }
  };
  const LAST = `${CARDS}.at(-1)?.dataset.arg2 === 'p${N - 1}'`;
  const press = async (/** @type {ReturnType<typeof key>} */ k) => {
    await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };

  await t.test('few parts drawn', async () => {
    await b.evaluate(`location.hash = '#/teile'; scrollTo(0, 0); true`);
    await until(`${CARDS}.length > 0`, 'parts tiles');
    await settle();
    const m = await settled(`({ cards: ${CARDS}.length, nodes: document.querySelectorAll('#parts-main *').length,
      order: document.getElementById('parts-order').value })`);
    assert.equal(m.order, 'color');
    assert.ok(m.cards > 10 && m.cards < 300, `cards drawn: ${m.cards}, nodes: ${m.nodes}`);
    assert.ok(m.nodes < 6000, `nodes: ${m.nodes}`);
  });

  await t.test('cards after a header start a row; the header spans it', async () => {
    const m = await settled(`(() => {
      const list = document.querySelector('#parts-main .parts-list');
      const left = list.getBoundingClientRect().left;
      const bad = [];
      for (const h of list.querySelectorAll(':scope > .group-hd')) {
        const next = h.nextElementSibling;
        if (Math.abs(h.getBoundingClientRect().width - list.clientWidth) > 2) bad.push('width ' + h.textContent.trim());
        if (next?.classList.contains('part-card') && Math.abs(next.getBoundingClientRect().left - left) > 2)
          bad.push('left ' + next.dataset.arg2);
      }
      return bad.slice(0, 5);
    })()`);
    assert.deepEqual(m, []);
  });

  await t.test('ArrowDown walks line by line across the headers', async () => {
    const at = `(() => { const e = document.activeElement.closest('.part-card');
      return { nr: e?.dataset.arg2, top: e ? Math.round(e.getBoundingClientRect().top + scrollY) : null,
        tops: ${CARDS}.map(c => Math.round(c.getBoundingClientRect().top + scrollY)) }; })()`;
    await b.evaluate(`document.querySelector('#parts-main .parts-list .tile-open').focus(); true`);
    assert.equal(await b.evaluate(`document.querySelectorAll('#parts-main .tile-open[tabindex="0"]').length`), 1);
    let was = await b.evaluate(at);
    for (let i = 0; i < 6; i++) {
      await press(key('ArrowDown', 'ArrowDown', 40));
      const now = await b.evaluate(at);
      assert.ok(now.top > was.top, `step ${i}: ${was.nr} → ${now.nr} goes down`);
      const between = now.tops.filter((/** @type {number} */ y) => y > was.top + 1 && y < now.top - 1);
      assert.deepEqual(between, [], `step ${i}: ${was.nr} → ${now.nr} skips no line`);
      was = now;
    }
  });

  await t.test('End reaches the last part, Ctrl+Home the first', async () => {
    const at = `(() => { const e = document.activeElement.closest('.part-card'); const r = e?.getBoundingClientRect();
      return { nr: e?.dataset.arg2, inView: !!r && r.top < innerHeight && r.bottom > 0 }; })()`;
    await b.evaluate(`document.querySelector('#parts-main .parts-list .tile-open').focus(); true`);
    await press(key('End', 'End', 35));
    await settle();
    assert.deepEqual(await settled(at), { nr: `p${N - 1}`, inView: true });
    assert.ok((await settled(`${CARDS}.length`)) < 300, 'the window stays bounded');
    await press({ ...key('Home', 'Home', 36), modifiers: 2 });
    await settle();
    assert.deepEqual(await settled(at), { nr: 'p0', inView: true });
  });

  await t.test('the last part is reachable, the headers name colour and the whole group', async () => {
    await toEnd(LAST);
    const m = await settled(`(() => { const c = ${CARDS}; const last = c.at(-1);
      return { cards: c.length, last: last?.dataset.arg2, inView: !!last && last.getBoundingClientRect().top < innerHeight,
        nodes: document.querySelectorAll('#parts-main *').length }; })()`);
    assert.equal(m.last, `p${N - 1}`);
    assert.ok(m.inView, 'the last part is in view');
    assert.ok(m.cards < 300, `cards drawn: ${m.cards}`);
    assert.ok(m.nodes < 6000, `nodes: ${m.nodes}`);
    const c = await settled(CHECK);
    assert.deepEqual(c.wrong, []);
    for (const [color, text] of Object.entries(c.counts))
      assert.ok(text.includes(String(groupSize[color])), `${color}: ${text}, expected ${groupSize[color]}`);
    // The group across the page boundary: scroll back to it and read its header.
    for (let i = 0; i < 60; i++) {
      const at = await settled(`(() => { const h = [...document.querySelectorAll('#parts-main .group-hd')]
        .find(h => h.querySelector('.group-title').textContent.trim() === ${JSON.stringify(across)});
        if (h) return h.querySelector('.group-sub').textContent.trim();
        scrollBy(0, -1.5 * innerHeight); return null; })()`);
      if (at !== null) {
        assert.ok(at.includes(String(groupSize[across])), `${across}: ${at}, expected ${groupSize[across]}`);
        break;
      }
      assert.ok(i < 59, `header of ${across} drawn`);
      await settle();
    }
  });

  await t.test('a card keeps its place while the window moves', async () => {
    await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight / 2); true`);
    await settle();
    const place = (
      /** @type {string} */ nr,
    ) => `(() => { const c = ${CARDS}.find(c => c.dataset.arg2 === ${JSON.stringify(nr)});
      if (!c) return null; const r = c.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top + scrollY) }; })()`;
    const moved = [];
    for (let i = 0; i < 6; i++) {
      const nr = await settled(`(() => { const c = ${CARDS}; return c[c.length >> 1].dataset.arg2; })()`);
      const was = await b.evaluate(place(nr));
      await b.evaluate(`scrollBy(0, 700); true`);
      await settle();
      const now = await settled(place(nr));
      if (!now || now.left !== was.left || Math.abs(now.top - was.top) > 30)
        moved.push(`${nr}: ${JSON.stringify(was)} → ${JSON.stringify(now)}`);
    }
    assert.deepEqual(moved, []);
  });

  await t.test('print draws every part and header', async () => {
    const m = await b.evaluate(`(() => { dispatchEvent(new Event('beforeprint'));
      const n = { cards: ${CARDS}.length, heads: document.querySelectorAll('#parts-main .group-hd').length };
      dispatchEvent(new Event('afterprint')); return n; })()`);
    assert.deepEqual(m, { cards: N, heads: Object.keys(groupSize).length });
  });

  await t.test('on a phone the window holds and the headers span the row', async () => {
    await size(b, 390, true);
    await b.evaluate(`scrollTo(0, 0); true`);
    await settle();
    await toEnd(LAST);
    const m = await settled(`(() => { const list = document.querySelector('#parts-main .parts-list');
      const h = list.querySelector(':scope > .group-hd');
      return { cards: ${CARDS}.length, last: ${CARDS}.at(-1)?.dataset.arg2,
        full: Math.abs(h.getBoundingClientRect().width - list.clientWidth) <= 2 }; })()`);
    assert.deepEqual({ last: m.last, full: m.full }, { last: `p${N - 1}`, full: true });
    assert.ok(m.cards < 300, `cards drawn: ${m.cards}`);
    assert.deepEqual((await settled(CHECK)).wrong, []);
    await size(b, 1280, false, 900);
  });
});
