/**
 * The server answers every failed login without a code alike, for accounts with and without a second
 * factor (no hint which names have one). “I have a code” is offered from the start; after such an
 * answer the page shows a neutral hint naming both cases (factor or wrong password), opens the code
 * field and marks nothing as wrong. Whoever has no factor signs in with the right password.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  askSecondFactor() back to formError() at the password → red: “a wrong password gives a
 *      neutral hint …” (error text, field marked)
 *   C  (07.12.2026) rule #btn-passkey[data-code-asked] removed from styles.css → red: “a wrong password gives a
 *      neutral hint …” (two passkey buttons)
 *   D  showCodeRow() no longer shows #lc-open when the row closes → red: “a corrected name closes
 *      the code field …” (no offer)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const shown = id => `getComputedStyle(document.getElementById('${id}')).display !== 'none'`;
const visible = id => `document.getElementById('${id}').checkVisibility()`;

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

  // The test server has no passkey domain; the button stands in for a server that has one.
  await app.until(`document.getElementById('login-screen').dataset.loginMethods === 'loaded'`, 'login methods');
  await app.b.evaluate(`document.getElementById('btn-passkey').hidden = false; true`);
  const wrongPassword = `document.getElementById('lu').value = 'ohnefaktor_${process.pid}';
      document.getElementById('lp').value = 'falsch-falsch-1';
      document.getElementById('btn-login').click(); true`;

  await t.test('“I have a code” is offered before the first attempt', async () => {
    assert.equal(await app.b.evaluate(visible('lc-open')), true);
  });

  await t.test('a wrong password gives a neutral hint and opens the code field', async () => {
    await app.b.evaluate(wrongPassword);
    await app.until(shown('lc-row'), 'code field');
    const look = await app.b.evaluate(`({ error: document.getElementById('lerr').textContent,
      hint: document.getElementById('login-hint').textContent,
      marked: document.getElementById('lp').getAttribute('aria-invalid'),
      offer: ${visible('lc-open')}, passkey: ${visible('btn-passkey')}, focus: document.activeElement?.id })`);
    // After logging out the form speaks the browser's language, which may be either.
    assert.match(look.hint, /^(Falls du einen zweiten Faktor|If you have set up a second factor)/);
    // The code row has its own passkey choice; a second one below the form would be one too many.
    assert.deepEqual(
      { ...look, hint: '' },
      { error: '', hint: '', marked: null, offer: false, passkey: false, focus: 'lc' },
    );
  });

  await t.test('a corrected name closes the code field and offers it again', async () => {
    await app.b.evaluate(`(() => { const u = document.getElementById('lu');
      u.value = 'ohnefaktor_${process.pid}'; u.dispatchEvent(new Event('input')); return true; })()`);
    await app.until(`!(${shown('lc-row')})`, 'code field gone');
    assert.equal(await app.b.evaluate(visible('lc-open')), true);
    assert.equal(await app.b.evaluate(visible('btn-passkey')), true);
  });

  await t.test('signs in with the right password, no code asked', async () => {
    await app.b.evaluate(wrongPassword);
    await app.until(shown('lc-row'), 'code field');
    await app.b.evaluate(`document.getElementById('lp').value = 'app-Passwort-1';
      document.getElementById('btn-login').click(); true`);
    await app.until(`${shown('app')} && !${shown('login-screen')}`, 'signed in', 300);
  });
});
