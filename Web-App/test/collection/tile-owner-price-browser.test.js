/**
 * The tiles of the collection in real Chrome, in the household with a storage location: the owner badges name the account by its display name, and the price
 * boxes of a row stand at one height.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  ownerBadges() again with o.username → red: “account details”
 *   B  `#gallery .scb > .price-badge{order:1}` removed → red: “price box at one height” (925 against 943)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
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

/** @param {import('node:test').TestContext} _t @param {string} name
 * @param {import('../helpers/app-browser').App} a
 */
async function accountDetails(_t, a, name) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery [data-arg="21318-1"]')`, 'Sammlung');
  assert.deepEqual(
    await b.evaluate(
      `[...document.querySelectorAll('#gallery .sc[data-arg="21318-1"] .owner-badge')].map(e => e.textContent)`,
    ),
    [`${name} (ich)`, `${name}_kind`],
  );
  await b.evaluate(`document.querySelector('#gallery .sc[data-arg="21318-1"]').click(); true`);
  await until(`document.querySelectorAll('#m-quantity .quantity-account').length === 2`, 'Set-Detail');
  assert.equal(await b.evaluate(text('#m-subtitle')), `21318-1 · Konten: ${name} (ich), ${name}_kind`);
  const font = await b.evaluate(`({ head: getComputedStyle(document.getElementById('m-subtitle')).fontFamily,
    nr: getComputedStyle(document.querySelector('#m-subtitle .setnr')).fontFamily,
    mono: getComputedStyle(document.documentElement).getPropertyValue('--mono') })`);
  assert.notEqual(font.head, font.nr, 'accounts in monospace');
  await b.evaluate(CLOSE);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function priceBox(_t, a) {
  const { b } = a;
  await go(a, '#/sammlung', `document.querySelectorAll('#gallery .price-badge:not([hidden])').length >= 3`, 'Preise');
  const lower = await b.evaluate(`(() => {
    const k = [...document.querySelectorAll('#gallery .sc')].map(c => ({ upper: Math.round(c.getBoundingClientRect().top),
      p: c.querySelector('.price-badge:not([hidden])')?.getBoundingClientRect().bottom }));
    const line = k.filter(x => x.upper === k[0].upper && x.p);
    return line.map(x => Math.round(x.p)); })()`);
  assert.ok(lower.length >= 3, `too few tiles in the first row: ${lower}`);
  assert.equal(new Set(lower).size, 1, `price boxes at different heights: ${lower}`);
}

test('tile details', { concurrency: 1, timeout: 400_000 }, async t => {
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
  const checks = [
    ['account details', accountDetails],
    ['price box at one height', priceBox],
  ];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
