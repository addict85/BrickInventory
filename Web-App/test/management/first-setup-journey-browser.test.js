/**
 * The first evening of a new installation in one go, in real Chrome: the wizard opens over the empty
 * collection and leads to the first set, the set stands in the collection with its price, and the build list
 * composed by hand holds its parts. Each step has tests of its own; this one holds the way between them.
 *
 * Counter-checks (measured 27.12.2026, each alone, bundle rebuilt):
 *   A  setupTarget() (views/setup/setup.js) only closes the wizard → red: “the wizard leads to the first set …”
 *      (no form)
 *   B  plAddSet() (views/partslist/build-list.js) no longer calls plGenerate() → red: “the build list by
 *      hand …” (no parts)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { catalogSet } = require('../helpers/inventory');

const SN = '91731-1';
const INVENTORY = 99_091_731;

/** An empty installation whose catalogue knows one set with two kinds of parts and a figure.
 * @param {import('../helpers/db').TestDb} db */
async function freshInstallation(db) {
  await db.run(`DELETE FROM global_settings WHERE key IN ('einrichtung_erledigt', 'default_currency')`);
  await catalogSet(db, SN, { name: 'Bahnhof' });
  // Everyone's catalogue: a number only some account captured stays unknown to the others.
  await db.run(`UPDATE rb_sets SET source = 'csv' WHERE set_num = $1`, [SN]);
  await db.run('INSERT INTO rb_inventories (id, version, set_num) VALUES ($1, 1, $2) ON CONFLICT (id) DO NOTHING', [
    INVENTORY,
    SN,
  ]);
  await db.run('DELETE FROM rb_inventory_parts WHERE inventory_id = $1', [INVENTORY]);
  await db.run(`INSERT INTO rb_colors (id, name, rgb) VALUES (4, 'Red', 'C91A09') ON CONFLICT (id) DO NOTHING`);
  for (const [number, name, quantity] of [
    ['3001', 'Brick 2 x 4', 6],
    ['3003', 'Brick 2 x 2', 4],
  ]) {
    await db.run('INSERT INTO rb_parts (part_num, name) VALUES ($1, $2) ON CONFLICT (part_num) DO NOTHING', [
      number,
      name,
    ]);
    await db.run(
      `INSERT INTO rb_inventory_parts (inventory_id, part_num, color_id, quantity, is_spare)
       VALUES ($1, $2, 4, $3, false)`,
      [INVENTORY, number, quantity],
    );
  }
  // Without a figure of its own the server asks Rebrickable, which this test cannot reach.
  await db.run(`INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ('fig-917311', 'Lokführer')
                ON CONFLICT DO NOTHING`);
  await db.run(
    `INSERT INTO set_minifigs (set_number, fig_number, quantity) VALUES ($1, 'fig-917311', 1) ON CONFLICT DO NOTHING`,
    [SN],
  );
}

const opened = (/** @type {string} */ id) => `document.getElementById('${id}')?.classList.contains('open')`;

test('from the first setup to a build list by hand', { concurrency: 1, timeout: 240_000 }, async t => {
  const a = await startApp(t, { name: `reise_${process.pid}`, currency: null, holding: freshInstallation });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, db, uid, until, settle, furtherCodes } = a;
  const click = (/** @type {string} */ sel) =>
    b.evaluate(`document.querySelector(${JSON.stringify(sel)}).click(); true`);
  /** @param {string} id @param {string} value */
  const type = (id, value) =>
    b.evaluate(`(() => { const f = document.getElementById('${id}'); f.focus(); f.value = ${JSON.stringify(value)};
      for (const e of ['input', 'change']) f.dispatchEvent(new Event(e, { bubbles: true })); return true; })()`);

  await t.test('the wizard leads to the first set, with nothing but the currency', async () => {
    await until(opened('setup-modal'), 'wizard over the empty collection');
    // Another currency than the server's: only a changed default is an administrator step.
    await type('wiz-currency', 'EUR');
    await click('#wiz-next');
    await until(opened('stepup-modal'), 'confirmation of the installation default');
    await type('su-code', furtherCodes[0] ?? '');
    await click('#su-confirm');
    for (const step of ['rebrickable', 'bricklink', 'brickset']) {
      await until(`!!document.querySelector('.wiz-step.active[data-step="${step}"]')`, `step ${step}`);
      await click('#wiz-next');
    }
    await until(`!!document.querySelector('.wiz-step.active[data-step="first-set"]')`, 'last step');
    await click('[data-click="setupTarget"][data-arg="number"]');
    await until(opened('add-set-modal'), 'form for the first set');
    assert.equal(await b.evaluate(opened('setup-modal')), false, 'the wizard makes way for the form');
    await settle();
    const done = await db.get(`SELECT value FROM global_settings WHERE key = 'einrichtung_erledigt'`);
    assert.equal(done?.value, '1', 'the wizard does not come back');
  });

  await t.test('the set stands in the collection with the price as typed', async () => {
    await type('add-num', SN);
    await type('add-price', "1'299.90");
    await click('#btn-add');
    await until(
      `/${SN.slice(0, 5)}/.test(document.getElementById('gallery').textContent)`,
      'set in the collection',
      200,
    );
    const row = await db.get('SELECT purchase_price, currency FROM set_acquisitions WHERE user_id = $1', [uid]);
    assert.deepEqual([Number(row?.purchase_price), row?.currency], [1299.9, 'EUR']);
    await settle();
  });

  await t.test('the build list by hand holds the parts of the set', async () => {
    await b.evaluate(`document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`);
    await click('.ntab[data-tab="partslist"]');
    await until(`!!document.getElementById('pl-setnr')`, 'build list page');
    await type('pl-setnr', SN);
    await click('#btn-pl-add');
    await until(`document.querySelectorAll('#pl-result .pl-have-input').length > 0`, 'parts of the set', 200);
    const need = await b.evaluate(
      `[...document.querySelectorAll('#pl-result .pl-have-input')].map(e => Number(e.dataset.need)).sort((x, y) => y - x)`,
    );
    assert.deepEqual(need, [6, 4, 1], 'two kinds of parts and the figure');
  });
});
