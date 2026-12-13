/**
 * Logging out and logging in as another account in the same tab leaves nothing of the previous account:
 * the page that shows the next account is a fresh document (a marker set under the previous one is gone),
 * and the previous account's name and sets are not in it. Real app in Chrome; A → B online, then B → A
 * while the browser claims to be offline.
 *
 * Counter-checks (measured 01.12.2026):
 *   A  in session.js btn-logout without `location.replace('/')` and enterAfterLogin() without the
 *      previousAccount reload → red: “online” (timeout „fresh page after logout“)
 *   B  in btn-logout without `sessionState.previousAccount = …` → red: “offline” (the logout waits
 *      for `online`, the login of A keeps B's page)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { holdsSet } = require('../helpers/inventory');

const PASS = { first: 'app-Passwort-1', second: 'zweites-Konto-1' };

/** @param {any} app @param {string} name @param {string} password */
async function loginAs(app, name, password) {
  await app.until(
    `typeof document.getElementById('btn-login')?.onclick === 'function' && getComputedStyle(document.getElementById('login-screen')).display !== 'none'`,
    'login mask',
  );
  await app.b.evaluate(`document.getElementById('lu').value = ${JSON.stringify(name)};
    document.getElementById('lp').value = ${JSON.stringify(password)}; document.getElementById('btn-login').click(); true`);
  await app.until(
    `(document.getElementById('ubadge')?.textContent || '').includes(${JSON.stringify(name)})`,
    `${name} logged in`,
    300,
  );
  await app.settle();
}

/** @param {any} app @param {string} previous */
async function assertNothingOf(app, previous) {
  assert.equal(await app.b.evaluate(`window.previousAccountMarker === undefined`), true, 'the page is not a fresh one');
  const html = await app.b.evaluate(`document.documentElement.outerHTML`);
  assert.ok(!html.includes(`>${previous}<`) && !html.includes(`"${previous}"`), `${previous} still in the page`);
}

test('an account switch in one tab leaves nothing of the previous account', { timeout: 240_000 }, async t => {
  const first = `wechsel_${process.pid}`;
  const second = `${first}_b`;
  // Both without administrator role: they log in with the password alone.
  const app = await startApp(t, {
    name: first,
    holding: async (db, uid) => {
      await db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]);
      await holdsSet(db, uid, '10294-1', 1, { price: 100 });
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
  await app.db.run(
    `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin)
     VALUES ($1, $2, $3, true, true, false)`,
    [second, `${second}@example.org`, await bcrypt.hash(PASS.second, 4)],
  );
  const mark = () => app.b.evaluate(`window.previousAccountMarker = true; true`);

  await t.test('online', async () => {
    await app.until(`document.getElementById('gallery').innerHTML.includes('10294')`, 'set of the first account');
    await app.b.evaluate(`document.querySelector('.ntab[data-tab="finance"]')?.click(); true`);
    await app.settle();
    await mark();
    await app.b.evaluate(`document.getElementById('btn-logout').click(); true`);
    // The old page shows the mask before the reload replaces it: a login typed there is lost.
    await app.until('window.previousAccountMarker === undefined', 'fresh page after logout');
    await loginAs(app, second, PASS.second);
    await assertNothingOf(app, first);
    assert.ok(
      !(await app.b.evaluate(`document.documentElement.outerHTML.includes('10294')`)),
      'set of the first account',
    );
  });

  await t.test('offline', async () => {
    await mark();
    // navigator.onLine can be wrong (captive portal, flaky Wi-Fi) while requests still go through.
    await app.b.evaluate(`Object.defineProperty(navigator, 'onLine', { get: () => false }); true`);
    await app.b.evaluate(`document.getElementById('btn-logout').click(); true`);
    await loginAs(app, first, PASS.first);
    await assertNothingOf(app, second);
  });
});
