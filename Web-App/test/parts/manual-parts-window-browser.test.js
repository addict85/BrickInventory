/**
 * 200 manually captured parts and as many figures in Chrome, as tiles and as a table, on a desktop and a
 * phone: scrolled to the end the tiles keep their height, only a window is drawn, the last entry is
 * reachable and the entries from sets follow it.
 *
 * Counter-checks (each alone):
 *   A  `grid-column` taken off `.win-spacer` in styles.css → the tile cases red (“an entry is … px high”)
 *   B  active() in window-rows-parts.js always false (all entries at once) → “the list draws a window” red
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { size } = require('../helpers/browser-steps');

const N = 200;
const manual = Array.from({ length: N }, (_, i) => ({
  part_number: `m${i}`,
  part_name: `Handteil ${i}`,
  color_id: 5,
  color_name: 'Red',
  color_hex: 'C91A09',
  quantity: 1,
}));

const figs = manual.map(p => ({ fig_number: p.part_number, fig_name: p.part_name, quantity: 1 }));

/** Per kind: view, address, view switch, the manual list, an entry of the list below it. */
const KINDS = {
  parts: ['parts', 'teile', 'parts-view', '#manual-parts-list', '#parts-main :is(.part-card, tbody tr)'],
  figures: ['minifigs', 'minifiguren', 'figs-view', '#manual-figs-list', '#figs-list :is(.part-card, tbody tr)'],
};

test('a long list of manual entries scrolls to its end in both views', { timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `mpwin_${process.pid}`,
    intercept: [
      {
        pattern: '*v2/parts/manual*',
        contains: '/v2/parts/manual',
        response: { success: true, parts: manual, total: N, page: 1, page_size: 0 },
      },
      {
        pattern: '*v2/parts?*',
        contains: '/v2/parts?',
        response: {
          success: true,
          parts: [{ part_number: 's1', part_name: 'Setteil', color_id: 5, color_name: 'Red', total_quantity: 1 }],
          total: 1,
          next_cursor: null,
        },
      },
      {
        pattern: '*v2/minifigs/manual*',
        contains: '/v2/minifigs/manual',
        response: { success: true, figs, total: N },
      },
      {
        pattern: '*v2/minifigs?*',
        contains: '/v2/minifigs?',
        response: {
          success: true,
          figs: [{ fig_number: 'fig-000001', fig_name: 'Setfigur', quantity: 1, total_quantity: 1, source: 'set' }],
          total: 1,
          next_cursor: null,
        },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  /** What the manual list shows now: its drawn entries' greatest height and the last one drawn. */
  /** @param {string} list */
  const state = list =>
    b.evaluate(`(() => {
      const els = [...document.querySelectorAll('${list} [data-win]')];
      return { drawn: els.length, tallest: Math.max(0, ...els.map(e => e.getBoundingClientRect().height)),
        page: document.documentElement.scrollHeight,
        last: document.querySelector('${list} [data-win="${N - 1}"]')?.getBoundingClientRect().height ?? 0 };
    })()`);
  for (const [kind, [name, address, toggle, list, below]] of Object.entries(KINDS))
    for (const [width, phone, view] of /** @type {[number, boolean, string][]} */ ([
      [1280, false, 'grid'],
      [1280, false, 'table'],
      [390, true, 'grid'],
      [390, true, 'table'],
    ])) {
      await t.test(`${kind}, ${width} px, ${view}`, async () => {
        await size(b, width, phone);
        await app.openView(name ?? '', address ?? '');
        await b.evaluate(`(() => { const v = document.getElementById('${toggle}');
        if (v.value !== '${view}') { v.value = '${view}'; v.dispatchEvent(new Event('change', { bubbles: true })); }
        scrollTo(0, 0); return true; })()`);
        await settle();
        await until(`document.querySelectorAll('${list} [data-win]').length > 0`, 'manual entries drawn');
        const seen = [];
        for (let i = 0; i < 60; i++) {
          await b.evaluate(`(scrollBy({ top: 600, behavior: 'instant' }), document.querySelector('${list} .tw')?.scrollBy(0, 600),
          new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))`);
          const s = await state(list ?? '');
          seen.push(s);
          assert.ok(s.tallest < 600, `an entry is ${s.tallest} px high at step ${i}`);
          assert.ok(s.page < 60_000, `the page is ${s.page} px high at step ${i}`);
          if (s.last > 0) break;
        }
        assert.ok(seen.at(-1)?.last, `the last manual entry was never drawn: ${JSON.stringify(seen.at(-1))}`);
        assert.ok(
          seen.every(s => s.drawn < N),
          'the list draws a window, not all entries',
        );
        await until(
          `(() => { scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
          const r = document.querySelector('${below}')?.getBoundingClientRect();
          return !!r && r.top < innerHeight && r.bottom > 0; })()`,
          'the entries from sets below the manual ones',
        );
      });
    }
});
