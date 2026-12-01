/**
 * The server answers a failed login without a code with "code needed" for every account, also one
 * without a second factor (no hint which names lack one). Whoever has no factor mistypes the
 * password once, sees the code field as optional, and signs in with it left empty.
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  loginFieldsFilled() requiring the code again once the field is shown → red: “signs in with
 *      the code field left empty” (timeout: signed in)
 *   B  askSecondFactor() without the status line → red: “a wrong password shows the optional
 *      code field” (the neutral sentence is missing)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers/app-browser');

const shown = id => `getComputedStyle(document.getElementById('${id}')).display !== 'none'`;

test('login without a second factor after one mistyped password', { timeout: 180_000 }, async t => {
  const app = await startApp(t, {
    name: `ohnefaktor_${process.pid}`,
    // A normal account: administrators need a factor.
    holding: (db, uid) => db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]),
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  await app.b.evaluate(`window.__alt = true; document.getElementById('btn-logout').click(); true`);
  await app.until(`!window.__alt && ${shown('login-screen')}`, 'sign-in form');

  await t.test('a wrong password shows the optional code field', async () => {
    await app.b.evaluate(`document.getElementById('lu').value = 'ohnefaktor_${process.pid}';
      document.getElementById('lp').value = 'falsch-falsch-1';
      document.getElementById('btn-login').click(); true`);
    await app.until(shown('lc-row'), 'code field');
    const status = await app.b.evaluate(`document.getElementById('lc-status').textContent`);
    // After logging out the form speaks the browser's language, which may be either.
    assert.match(status, /Passwort falsch oder Code nötig|Wrong password or code needed/);
    assert.match(status, /Codefeld leer lassen|leave the code field empty/);
  });

  await t.test('signs in with the code field left empty', async () => {
    await app.b.evaluate(`document.getElementById('lp').value = 'app-Passwort-1';
      document.getElementById('lc').value = '';
      document.getElementById('btn-login').click(); true`);
    await app.until(`${shown('app')} && !${shown('login-screen')}`, 'signed in', 300);
  });
});
