/**
 * At 200 % font the account button stays inside the header and the tab bar right below it, in real Chrome, in the household with a storage location.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  --header-h fixed 58px → red: “200 % font” (button 60.5 > header 58)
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
async function largeFont(_t, a) {
  const { b } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  try {
    await b.evaluate(`document.documentElement.style.fontSize = '32px'; true`);
    await a.settle(2000);
    const m = await b.evaluate(`(() => { const r = s => document.querySelector(s).getBoundingClientRect();
      return { head: r('header').bottom, button: r('.ubadge-button').bottom, buttonTop: r('.ubadge-button').top, nav: r('nav').top }; })()`);
    assert.ok(m.button <= m.head && m.buttonTop >= 0, `account button sticks out of the header: ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.nav - m.head) < 1, `tab bar not below the header: ${JSON.stringify(m)}`);
  } finally {
    await b.evaluate(`document.documentElement.style.fontSize = ''; true`);
  }
}

test('200 % font', { concurrency: 1, timeout: 400_000 }, async t => {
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
  const checks = [['200 % font', largeFont]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
