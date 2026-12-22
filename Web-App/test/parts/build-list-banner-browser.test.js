/**
 * The Rebrickable banner appears on the build list and not in the finances, in real Chrome, in the household with a storage location.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  build list not in the :has() list of the banner → red: “build list with a lanyard”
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
async function buildList(_t, a) {
  const { b } = a;
  await b.evaluate(
    `(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('bim_rb_hint_dismissed')) localStorage.removeItem(k); return true; })()`,
  );
  await go(a, '#/bauliste', `document.getElementById('tab-partslist').classList.contains('active')`, 'Bauliste');
  assert.equal(await b.evaluate(`document.getElementById('rb-hint').checkVisibility()`), true, 'band is missing');
  await go(a, '#/finanzen', `document.getElementById('tab-finance').classList.contains('active')`, 'Finanzen');
  assert.equal(await b.evaluate(`document.getElementById('rb-hint').checkVisibility()`), false, 'band in finances');
}

test('build list banner', { concurrency: 1, timeout: 400_000 }, async t => {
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
  const checks = [['build list with a lanyard', buildList]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
