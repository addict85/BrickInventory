/**
 * Tiles of sets and parts are read out by their name, without the parts of the tile, and a part's name
 * is in the account language, in real Chrome, in the household with a storage location.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  tileName(): parts without aria-hidden → red: “tile names”
 *   B  (19.12.2026) partName() in i18n.js returns `en` unchanged → red: “tile names” (Brick 2 x 4)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;

/** Name and description in the accessibility tree, as a screen reader gets them.
 * @param {string} sel
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function vorgelesen(b, sel) {
  const { root } = await b.tab('DOM.getDocument', { depth: 0 });
  const { nodeId } = await b.tab('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
  assert.ok(nodeId, `${sel} is missing`);
  const { nodes } = await b.tab('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
  return { name: nodes[0].name?.value || '', description: nodes[0].description?.value || '' };
}

/** @param {string} hash @param {string} ready @param {string} was
 * @param {import('../helpers/app-browser').App} a
 */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** @param {import('node:test').TestContext} _t @param {string} name
 * @param {import('../helpers/app-browser').App} a
 */
async function tileNames(_t, a, name) {
  const { b } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery [data-arg="21318-1"]')`, 'Sammlung');
  const set = await vorgelesen(b, '#gallery .sc[data-arg="21318-1"] .tile-open');
  assert.equal(set.name, '21318-1 Tree House');
  assert.match(set.description, /2019 · Ideas/);
  assert.match(set.description, /Marktpreis/);
  assert.match(set.description, new RegExp(`${name} \\(ich\\)`));

  await go(a, '#/teile', `!!document.querySelector('#tab-parts .part-card')`, 'Teile');
  const part = await vorgelesen(b, '#tab-parts .part-card .tile-open');
  // German interface: the part name is translated word by word (shared/part-words.json), the colour too.
  assert.match(part.name, /^\d+ (Stein|Platte) \d x \d \S+$/);
  assert.ok(part.name.length <= 40, part.name);
  assert.match(part.description, /×12/);

  await go(a, '#/minifiguren', `!!document.querySelector('#tab-minifigs .tile-open')`, 'Minifiguren');
  const minifig = await vorgelesen(b, '#tab-minifigs .tile-open[data-arg2="fig-000001"]');
  assert.equal(minifig.name, 'fig-000001 Marty McFly');

  await go(a, '#/katalog', `!!document.querySelector('#catalog-grid .sc')`, 'Katalog');
  const catalog = await vorgelesen(b, '#catalog-grid .sc[data-arg="10294-1"] .tile-open');
  assert.equal(catalog.name, '10294-1 Titanic');
  assert.match(catalog.description, /Teile/);
}

test('tile names', { concurrency: 1, timeout: 400_000 }, async t => {
  const name = `r22_${process.pid}`;
  const a = await startApp(t, {
    name,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      await db.run(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Regal')`, [uid]);
      // A job, so that „Einzelne Aufträge“ appears as an expandable list.
      await db.run(`INSERT INTO jobs (type, due_at) VALUES ('account_files', NOW() + interval '5 hours')`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'account_files' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App, name: string) => Promise<void>][]} */
  const checks = [['tile names', tileNames]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
