/**
 * The parts list ordered by category (views/parts/parts.js, parts-jump.js): the jump offers the categories of
 * the filter list in the UI language, and choosing one the second cursor page holds loads that page and
 * scrolls to the category's first part.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  showJumpChoices() offering the jump for 'color' only → red: “the jump offers the categories” (box hidden)
 * Counter-checks (planned, verify in test phase):
 *   B  KINDS.category.of() reading category_name instead of category_label → red: “the jump loads the
 *      category's page …” (toast “Keine Teile …” instead of the part)
 *   C  partsParams() leaving out order=category (only 'color' is the default) → red: “the jump offers …”
 *      (no intercepted page, the list stays empty)
 *
 * Measured with the filter row:
 *   D  the width of .list-jump or of the selects in .parts-filter-bar removed → red: “all filters stand on one line”
 *   E  the German order.color back to 'Nach Farbe gruppiert' → red: “every choice fits its narrow field …”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { size } = require('../helpers/browser-steps');

const N = 400;
const HALF = N / 2;
const GROUP = 40;
/** English names as the catalog has them; the jump shows them in German. */
const LABELS = ['Bricks', 'Plates', 'Tiles', 'Bricks Sloped', 'Technic Pins', 'Wheels', 'Panels', 'Windows'];
const label = (/** @type {number} */ i) => LABELS[Math.floor(i / GROUP) % LABELS.length] ?? null;
const all = Array.from({ length: N }, (_, i) => ({
  part_number: `c${i}`,
  part_name: `Teil ${i}`,
  color_id: 1,
  color_name: 'Red',
  color_hex: '#c00000',
  category_name: String(Math.floor(i / GROUP) + 1),
  category_label: i < HALF ? label(i) : `${label(i)} Extra`,
  total_quantity: 1,
}));
const categories = [...new Set(all.map(p => p.category_label))].map((l, i) => ({
  category_name: String(i + 1),
  label: l,
  unique_parts: GROUP,
  total_quantity: GROUP,
}));
/** A category only the second page holds, and its first part. */
const LATE = /** @type {(typeof all)[number]} */ (all[HALF + GROUP]);

test('parts list ordered by category: jump to a category', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `pcat_${process.pid}`,
    allDesigns: true,
    intercept: [
      {
        pattern: '*v2/parts/categories*',
        contains: '/v2/parts/categories',
        response: { success: true, categories },
      },
      {
        pattern: '*v2/parts?*',
        contains: 'cursor=k2',
        response: { success: true, parts: all.slice(HALF), total: N, next_cursor: null },
      },
      {
        pattern: '*v2/parts?*',
        contains: 'order=category&exclude_manual=1&cursor=&',
        response: { success: true, parts: all.slice(0, HALF), total: N, next_cursor: 'k2' },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await size(b, 1280, false, 900);
  await b.evaluate(`location.hash = '#/teile'; scrollTo(0, 0); true`);
  await until(`!!document.getElementById('parts-order')`, 'the parts tab');
  await b.evaluate(`(() => { const s = document.getElementById('parts-order'); s.value = 'category';
    s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);

  await t.test('the jump offers the categories', async () => {
    // The box keeps its place from the first frame on: only the filled choice says that the categories are there.
    await until(
      `!document.getElementById('parts-jump-box').hidden && document.getElementById('parts-jump').dataset.kind === 'category'`,
      'the categories of the jump',
    );
    const offered = await b.evaluate(`({
      label: document.querySelector('#parts-jump-box label').textContent.trim(),
      values: [...document.querySelectorAll('#parts-jump option')].map(o => o.value).filter(Boolean),
      texts: [...document.querySelectorAll('#parts-jump option')].map(o => o.textContent.trim()),
    })`);
    assert.equal(offered.label, 'Springen zu Kategorie');
    assert.deepEqual([...offered.values].sort(), categories.map(c => c.label).sort());
    assert.ok(offered.texts.includes('Steine'), `German names: ${offered.texts.join(', ')}`);
  });

  await t.test('all filters stand on one line', async () => {
    // The narrowest page of the designs: Brick caps it, with a household's account choice shown.
    await b.evaluate(`(() => { document.documentElement.dataset.theme = 'brick';
      const s = document.getElementById('scope-parts'); s.hidden = false; s.replaceChildren(new Option('Alle Konten')); return true; })()`);
    await settle();
    const m = await b.evaluate(`(() => { const box = [...document.querySelectorAll('.parts-filter-bar > *')]
      .filter(e => e.offsetParent && !e.classList.contains('vh')).map(e => e.getBoundingClientRect());
      return { n: box.length, lines: new Set(box.map(r => Math.round((r.top + r.bottom) / 2 / 8))).size,
        search: document.getElementById('parts-search').offsetWidth }; })()`);
    assert.deepEqual([m.n, m.lines], [7, 1], JSON.stringify(m));
    assert.ok(m.search >= 144, `search field: ${m.search} px`);
    await b.evaluate(
      `document.documentElement.removeAttribute('data-theme'); document.getElementById('scope-parts').hidden = true; true`,
    );
  });

  await t.test('every choice fits its narrow field in all languages', async () => {
    /** @type {[string, RegExp][]} */
    const fields = [
      ['parts-spare', /^parts\.filter\.(all|no_spare|spare)$/],
      ['parts-order', /^parts\.order\.(color|name|qty|category)$/],
      ['parts-jump', /^parts\.jump_choose(_category)?$/],
    ];
    /** @type {string[]} */
    const cut = [];
    for (const language of ['de', 'en', 'fr', 'it']) {
      const file = path.join(__dirname, '..', '..', 'public', 'locales', `${language}.js`);
      const texts = [...fs.readFileSync(file, 'utf8').matchAll(/'([\w.]+)':\s*'([^']*)'/g)];
      for (const [id, keys] of fields) {
        const choices = texts.filter(([, key]) => keys.test(key ?? '')).map(([, , text]) => text);
        assert.ok(choices.length >= 2, `${language} ${id}: ${choices.length} texts read`);
        const found =
          await b.evaluate(`(() => { const e = document.getElementById(${JSON.stringify(id)}), s = getComputedStyle(e);
          const c = document.createElement('canvas').getContext('2d'); c.font = s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
          const room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - (s.appearance === 'none' ? 0 : 18);
          return ${JSON.stringify(choices)}.filter(x => c.measureText(x).width > room + 1)
            .map(x => x + ' ' + Math.round(c.measureText(x).width) + '/' + Math.round(room)); })()`);
        cut.push(...found.map((/** @type {string} */ x) => `${language} ${id}: ${x}`));
      }
    }
    assert.deepEqual(cut, []);
  });

  await t.test("the jump loads the category's page and shows its first part", async () => {
    await settle();
    await b.evaluate(`(() => { const s = document.getElementById('parts-jump'); s.value = ${JSON.stringify(LATE.category_label)};
      s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await until(
      `(() => { const c = document.querySelector('#parts-main .part-card[data-arg2="${LATE.part_number}"]');
        if (!c) return false; const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })()`,
      'the first part of the late category in view',
    );
  });
});
