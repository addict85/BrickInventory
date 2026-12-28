/**
 * From a set's detail to its build list and back, in real Chrome: every row starts complete, a reduced one
 * is saved with the set, the BrickLink file holds exactly the difference, back leads to the open detail with
 * its count, and the next visit starts reduced. A list composed by hand waits meanwhile.
 *
 * Counter-checks (measured 26.12.2026, each alone, bundle rebuilt):
 *   A  presentOf in build-list-set.js always null → red: “the link opens the list with every row complete”
 *      (all fields 0)
 *   B  openModal() no longer waiting for flushMissing() → red: “back leads to the open detail, which counts what
 *      is missing” (count from before the last change)
 *   C  dropAddressOnly() left out of reportView() → red: “the menu opens the list composed by hand” (the set
 *      stays)
 *   D  park() left out of clearFor() → red: the same test (the list composed by hand is gone)
 *   E  fromDetail left out of routeOnStart() → red: “a reload keeps the set, the saved row and the way back” (the
 *      detail comes as a new entry instead of the one below)
 *   G  shortfallOf() without Math.max(0, …) around the amount → red: “a negative amount counts as nothing there”
 *      (more missing than the set needs)
 *   H  (28.12.2026) .pl-set-bar with position:sticky;bottom:1rem → red: “the bar with the count stands below the last
 *      row” (over the rows at the top of the list)
 *   F  plFillStock() left out of settleTable() → red: “a set nobody here owns starts with the own stock” (0)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { catalogSet, holdsPart, holdsSet } = require('../helpers/inventory');

const SN = '91126-1';
const OTHER = '10497-1';

/** @param {import('../helpers/db').TestDb} db @param {string} sn @param {[string, string, number, number][]} rows */
async function parts(db, sn, rows) {
  const id = 99_000_000 + Number(sn.slice(0, 5));
  await db.run('INSERT INTO rb_inventories (id, version, set_num) VALUES ($1, 1, $2) ON CONFLICT (id) DO NOTHING', [
    id,
    sn,
  ]);
  await db.run('DELETE FROM rb_inventory_parts WHERE inventory_id = $1', [id]);
  for (const [number, name, color, quantity] of rows) {
    await db.run('INSERT INTO rb_parts (part_num, name) VALUES ($1, $2) ON CONFLICT (part_num) DO NOTHING', [
      number,
      name,
    ]);
    await db.run(
      `INSERT INTO rb_inventory_parts (inventory_id, part_num, color_id, quantity, is_spare)
       VALUES ($1, $2, $3, $4, false)`,
      [id, number, color, quantity],
    );
  }
}

/** @param {import('../helpers/db').TestDb} db @param {number} uid */
async function holding(db, uid) {
  for (const [id, name, rgb, bl] of [
    [4, 'Red', 'C91A09', 5],
    [15, 'White', 'FFFFFF', 1],
  ])
    await db.run(
      `INSERT INTO rb_colors (id, name, rgb, bl_color_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET bl_color_id = $4`,
      [id, name, rgb, bl],
    );
  await catalogSet(db, SN, { name: 'Bauernhaus' });
  await catalogSet(db, OTHER, { name: 'Raumschiff' });
  // Everyone's catalogue: a number only some account captured stays unknown to the others.
  await db.run(`UPDATE rb_sets SET source = 'csv' WHERE set_num = $1`, [OTHER]);
  await parts(db, SN, [
    ['3001', 'Brick 2 x 4', 4, 6],
    ['3003', 'Brick 2 x 2', 15, 4],
  ]);
  await parts(db, OTHER, [['3020', 'Plate 2 x 4', 15, 3]]);
  // Without a figure of its own the server asks Rebrickable, which this test cannot reach.
  for (const [sn, number, quantity] of [
    [SN, 'fig-912601', 2],
    [OTHER, 'fig-912602', 1],
  ]) {
    await db.run('INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ($1, $1) ON CONFLICT DO NOTHING', [
      number,
    ]);
    await db.run(
      'INSERT INTO set_minifigs (set_number, fig_number, quantity) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [sn, number, quantity],
    );
  }
  await holdsSet(db, uid, SN);
  await holdsPart(db, uid, '3020', { colorId: 15, quantity: 2 });
}

const ROWS = `Object.fromEntries([...document.querySelectorAll('#pl-result .pl-have-input')]
  .map(e => [e.dataset.key, Number(e.value)]).sort())`;
const PAGE = `({ url: location.hash, view: document.querySelector('.tab.active')?.id,
  dialogs: [...document.querySelectorAll('.ovl.open')].map(o => o.id),
  missing: document.getElementById('m-missing')?.textContent ?? '' })`;
/** Types into a row as a person does: the field's own events. @param {string} key @param {number} value */
const type = (key, value) => `(() => { const f = document.querySelector('.pl-have-input[data-key="${key}"]');
  f.focus(); f.value = '${value}'; f.dispatchEvent(new Event('input', { bubbles: true }));
  f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
const LISTED = `!document.getElementById('pl-set-bar')?.hidden && document.querySelectorAll('#pl-result .pl-have-input').length`;
const DETAIL = `document.getElementById('set-modal').classList.contains('open') && !!document.getElementById('m-build-list')`;

test('build list of a set', { concurrency: 1, timeout: 240_000 }, async t => {
  const a = await startApp(t, { name: `plset_${process.pid}`, holding });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  await settle();
  const click = (/** @type {string} */ sel) =>
    b.evaluate(`document.querySelector(${JSON.stringify(sel)}).click(); true`);

  // The list composed by hand, with one row filled in, before the set comes in between.
  await click('.ntab[data-tab="partslist"]');
  await until(`!!document.getElementById('pl-setnr')`, 'build list');
  await b.evaluate(`document.getElementById('pl-setnr').value = '${OTHER}'; true`);
  await click('#btn-pl-add');
  await until(`document.querySelectorAll('#pl-result .pl-have-input').length === 2`, 'list by hand');
  assert.deepEqual(
    await b.evaluate(ROWS),
    { '3020__15': 0, 'fig-912602__0': 0 },
    'opened normally, nothing is there yet',
  );
  await b.evaluate(type('3020__15', 2));

  await t.test('the link opens the list with every row complete', async () => {
    await b.evaluate(`location.hash = '#/sammlung/set/${SN}'; true`);
    await until(DETAIL, 'detail');
    await settle();
    assert.equal((await b.evaluate(PAGE)).missing, '', 'a complete set counts missing parts');
    await click('#m-build-list');
    await until(LISTED, 'list of the set');
    assert.equal(await b.evaluate('location.hash'), `#/bauliste?set=${SN}`);
    assert.deepEqual(await b.evaluate(ROWS), { '3001__4': 6, '3003__15': 4, 'fig-912601__0': 2 });
    const page = await b.evaluate(`({ dialogs: document.querySelectorAll('.ovl.open').length,
      back: document.getElementById('pl-back').textContent, count: document.getElementById('pl-missing').textContent,
      stock: document.getElementById('btn-pl-stock').checkVisibility(),
      compose: document.getElementById('pl-setnr').checkVisibility() })`);
    assert.deepEqual(page, {
      dialogs: 0,
      back: 'Zurück zu Bauernhaus',
      count: 'Alles vorhanden',
      stock: false,
      compose: false,
    });
  });

  await t.test('the bar with the count stands below the last row', async () => {
    // Taller than the window, as a real set's list is; seen from its top, where a floating bar would lie over it.
    const place = await b.evaluate(`(() => { const rows = document.getElementById('pl-result');
      rows.style.paddingBottom = '200vh'; window.scrollTo(0, 0);
      const bar = document.getElementById('pl-set-bar').getBoundingClientRect();
      const result = { below: bar.top >= rows.getBoundingClientRect().bottom, outside: bar.top > innerHeight };
      rows.style.paddingBottom = ''; return result; })()`);
    assert.deepEqual(place, { below: true, outside: true });
  });

  await t.test('the BrickLink file holds exactly the difference', async () => {
    await b.evaluate(type('3001__4', 4));
    assert.equal(await b.evaluate(`document.getElementById('pl-missing').textContent`), '2 Teile fehlen');
    await b.evaluate(`window.__xml = []; window.open = () => ({});
      const make = URL.createObjectURL; URL.createObjectURL = x => { x.text().then(s => window.__xml.push(s)); return make(x); };
      true`);
    await click('#btn-pl-set-bl');
    await until('window.__xml.length === 1', 'file');
    const xml = await b.evaluate('window.__xml[0]');
    assert.equal((xml.match(/<ITEM>/g) || []).length, 1, xml);
    assert.match(xml, /<ITEMID>3001<\/ITEMID>\s*<COLOR>5<\/COLOR>[\s\S]*<MINQTY>2<\/MINQTY>/);
  });

  await t.test('a negative amount counts as nothing there', async () => {
    // Counted and saved while typing, before the field is left.
    await b.evaluate(type('fig-912601__0', -2).replace(/f\.dispatchEvent\(new Event\('change'.*?\)\);/, ''));
    assert.equal(await b.evaluate(`document.getElementById('pl-missing').textContent`), '4 Teile fehlen');
    await b.evaluate(type('fig-912601__0', -2));
    assert.equal(await b.evaluate(`document.getElementById('pl-missing').textContent`), '4 Teile fehlen');
    assert.equal((await b.evaluate(ROWS))['fig-912601__0'], 0, 'the field shows what is counted');
    await b.evaluate(type('fig-912601__0', 2));
  });

  await t.test('back leads to the open detail, which counts what is missing', async () => {
    // The save takes longer than the detail's reads: only waiting for it gives the right count.
    await b.evaluate(`(() => { const real = window.fetch;
      window.fetch = (u, o) => o?.method === 'PUT' && String(u).includes('/missing-parts')
        ? new Promise(r => setTimeout(r, 1500)).then(() => real(u, o)) : real(u, o); })(); true`);
    // Without a pause: the last change is saved by leaving, not by waiting.
    await b.evaluate(type('3003__15', 3));
    await click('#pl-back');
    await until(DETAIL, 'detail after back');
    await until(`!!document.getElementById('m-missing')`, 'count');
    assert.deepEqual(await b.evaluate(PAGE), {
      url: `#/sammlung/set/${SN}`,
      view: 'tab-gallery',
      dialogs: ['set-modal'],
      missing: '3 Teile fehlen',
    });
    const rows = await a.db.all('SELECT number, color_id, quantity FROM set_missing_parts WHERE user_id = $1', [a.uid]);
    assert.deepEqual(
      rows.map((/** @type {{ number: string, quantity: number }} */ r) => `${r.number}:${r.quantity}`).sort(),
      ['3001:2', '3003:1'],
    );
  });

  await t.test('a reload keeps the set, the saved row and the way back', async () => {
    await click('#m-build-list');
    await until(LISTED, 'list again');
    assert.deepEqual(await b.evaluate(ROWS), { '3001__4': 4, '3003__15': 3, 'fig-912601__0': 2 });
    const entries = await b.evaluate('history.length');
    await b.tab('Page.reload');
    await until(`document.readyState === 'complete' && ${LISTED}`, 'list after the reload');
    await settle();
    assert.equal(await b.evaluate('location.hash'), `#/bauliste?set=${SN}`);
    assert.deepEqual(await b.evaluate(ROWS), { '3001__4': 4, '3003__15': 3, 'fig-912601__0': 2 });
    await click('#pl-back');
    await until(DETAIL, 'detail after the reload');
    assert.equal(await b.evaluate('history.length'), entries, 'the detail is not the entry below');
  });

  await t.test('the menu opens the list composed by hand', async () => {
    await click('#set-modal [data-dialog-close]');
    await click('.ntab[data-tab="partslist"]');
    await until(`!!document.getElementById('pl-setnr')`, 'build list');
    await b.evaluate(`document.getElementById('pl-setnr').value = '${OTHER}'; true`);
    await click('#btn-pl-add');
    await until(`document.querySelectorAll('#pl-result .pl-have-input').length === 2`, 'list by hand');
    await b.evaluate(type('3020__15', 2));
    await b.evaluate(`location.hash = '#/bauliste?set=${SN}'; true`);
    await until(LISTED, 'list of the set');
    await click('.ntab[data-tab="partslist"]');
    await until(`document.getElementById('pl-setnr').checkVisibility()`, 'the page itself');
    assert.equal(await b.evaluate('location.hash'), '#/bauliste');
    assert.deepEqual(await b.evaluate(ROWS), { '3020__15': 2, 'fig-912602__0': 0 });
    assert.match(await b.evaluate(`document.getElementById('pl-sets').textContent`), /Raumschiff/);
    await b.evaluate('history.back(); true');
    await until(`${LISTED} === 3`, 'the set again');
    assert.equal((await b.evaluate(ROWS))['3001__4'], 4);
  });

  await t.test('a set nobody here owns starts with the own stock, and nothing is saved', async () => {
    await b.evaluate(`location.hash = '#/bauliste?set=${OTHER}'; true`);
    await until(`${LISTED} === 2`, 'list of the foreign set');
    assert.deepEqual(await b.evaluate(ROWS), { '3020__15': 2, 'fig-912602__0': 0 });
    const page = await b.evaluate(`({ back: document.getElementById('pl-back').checkVisibility(),
      hint: document.getElementById('pl-set-hint').textContent, count: document.getElementById('pl-missing').textContent,
      stock: document.getElementById('pl-stock-row').hidden })`);
    assert.match(page.hint, /nicht in deiner Sammlung/);
    assert.deepEqual([page.back, page.count, page.stock], [false, '2 Teile fehlen', false]);
    await b.evaluate(type('3020__15', 1));
    assert.equal(await b.evaluate(`document.getElementById('pl-missing').textContent`), '3 Teile fehlen');
    await click('.ntab[data-tab="gallery"]');
    await settle();
    const rows = await a.db.all('SELECT DISTINCT set_number FROM set_missing_parts WHERE user_id = $1', [a.uid]);
    assert.deepEqual(rows, [{ set_number: SN }]);
  });
});
