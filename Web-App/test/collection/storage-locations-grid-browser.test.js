/**
 * The storage location grid has no gaps in its dividers, in real Chrome, in the household with a storage location.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  storage location grid with column-gap:8px → red: “storage locations” (8 px gaps)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;

/** @param {string} hash @param {string} ready @param {string} was
 * @param {import('../helpers/app-browser').App} a
 */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function storageLocations(_t, a) {
  const { b } = a;
  await go(a, '#/lagerorte', `document.querySelectorAll('#storage-list .location-input').length > 0`, 'Lagerorte');
  const cells = await b.evaluate(`[...document.querySelector('#storage-list .location-grid > div').children]
    .map(z => { const r = z.getBoundingClientRect(); return [r.left, r.right, getComputedStyle(z).borderBottomWidth]; })`);
  for (let i = 1; i < cells.length; i++)
    assert.ok(Math.abs(cells[i][0] - cells[i - 1][1]) < 1, `gap in the divider: ${JSON.stringify(cells)}`);
  assert.equal(
    await b.evaluate(`document.querySelector('#storage-list .location-input').getAttribute('aria-label')`),
    'Lagerort umbenennen: Regal',
  );
}

test('storage locations', { concurrency: 1, timeout: 400_000 }, async t => {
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
  const checks = [['storage locations', storageLocations]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
