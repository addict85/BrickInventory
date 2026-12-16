/**
 * A large collection on the phone (390 × 844) in real Chrome: the sets start as a compact list, a line
 * under the loaded part says how far the list goes („60 von 70 Sets“, then „70 Sets“), rows off screen
 * are skipped by the browser, and a click on „Karten“ is kept across a reload.
 *
 * Counter-checks (each alone, then reverted):
 *   A  in public/js/views/gallery/collection.js currentView() without the phone default ('grid')
 *      → red: “the phone starts with the compact list …”
 *   B  showCount() not called after loadGalleryMore() → red: “scrolling to the end …” (stays „60 von 70“)
 *   C  the content-visibility rule for #gallery .sc removed in styles.css → red: “rows off screen …”
 *   D  chooseGalleryView() without stored.set() → red: “a click on cards is kept …” (list again)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsSet } = require('../helpers/inventory');

const SETS = 70;

async function collection(db, uid) {
  for (let i = 0; i < SETS; i++) {
    const number = `${91000 + i}-1`;
    await catalogSet(db, number, { name: `Grosses Set ${i}`, year: 2020, theme: 'City' });
    await holdsSet(db, uid, number, 1, { price: 20 });
  }
}

test('a large collection on the phone', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `large_${process.pid}`, phone: true, holding: collection });
  if (a.reason) return t.skip(a.reason);
  const { b, until, settle } = a;
  const count = () => b.evaluate(`document.getElementById('gallery-count').textContent.trim()`);

  await t.test('the phone starts with the compact list and names the loaded part', async () => {
    await until(`document.querySelectorAll('#gallery .sc').length >= 60`, 'first page');
    await settle();
    const m = await b.evaluate(`(() => {
      const row = document.querySelector('#gallery .sc').getBoundingClientRect();
      return { rows: !!document.querySelector('#gallery .sgrid.set-rows'), height: Math.round(row.height),
        width: Math.round(row.width), pressed: document.getElementById('vl').getAttribute('aria-pressed'),
        visible: document.getElementById('vl').checkVisibility() };
    })()`);
    assert.equal(m.rows, true, 'tiles instead of rows');
    assert.ok(m.height <= 120, `row ${m.height} px high`);
    assert.ok(m.width > 300, `row only ${m.width} px wide`);
    assert.equal(m.visible, true, 'cards/list toggle hidden');
    assert.equal(m.pressed, 'true');
    assert.match(await count(), /^60 von 70 Sets/);
  });

  await t.test('rows off screen are skipped by the browser', async () => {
    assert.equal(
      await b.evaluate(`getComputedStyle(document.querySelector('#gallery .sc:last-child')).contentVisibility`),
      'auto',
    );
  });

  await t.test('scrolling to the end loads the rest and says so', async () => {
    await b.evaluate(`scrollTo(0, document.documentElement.scrollHeight); true`);
    await until(`document.querySelectorAll('#gallery .sc').length === ${SETS}`, 'second page', 200);
    await settle();
    assert.equal(await count(), '70 Sets');
  });

  await t.test('a click on cards is kept across a reload', async () => {
    await b.evaluate(`scrollTo(0, 0); document.getElementById('vg').click(); true`);
    await settle();
    assert.equal(await b.evaluate(`!!document.querySelector('#gallery .sgrid.set-rows')`), false, 'still rows');
    await b.tab('Page.reload');
    await until(`document.querySelectorAll('#gallery .sc').length >= 60`, 'gallery after the reload', 300);
    await settle();
    const m = await b.evaluate(`({ rows: !!document.querySelector('#gallery .sgrid.set-rows'),
      pressed: document.getElementById('vg').getAttribute('aria-pressed') })`);
    assert.deepEqual(m, { rows: false, pressed: 'true' });
  });
});
