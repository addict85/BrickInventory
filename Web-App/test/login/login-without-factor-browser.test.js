/**
 * The server answers every failed login without a code alike, for accounts with and without a second
 * factor (no hint which names have one). “Sign in with a one-time code” is offered from the start; after
 * such an answer the page shows an error naming both causes (wrong password or missing code), opens the
 * code field as optional and leaves the focus on the password. Whoever has no factor signs in with the
 * right password.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  (17.12.2026) askSecondFactor() back to the blue #login-hint without formError() → red: “a wrong
 *      password is an error …” (no error text, field not marked, focus in the code field)
 *   C  (07.12.2026) rule #btn-passkey[data-code-asked] removed from styles.css → red: “a wrong password is an
 *      error …” (two passkey buttons)
 *   D  showCodeRow() no longer shows #lc-open when the row closes → red: “a corrected name closes
 *      the code field …” (no offer)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

/** @param {string} id */
// After sign-in the login screen leaves the page (parkLoginScreen): a missing element is not shown.
const shown = id => `(e => !!e && getComputedStyle(e).display !== 'none')(document.getElementById('${id}'))`;
/** @param {string} id */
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

  await t.test('“Sign in with a one-time code” is offered before the first attempt', async () => {
    assert.equal(await app.b.evaluate(visible('lc-open')), true);
  });

  await t.test('a wrong password is an error and opens the optional code field', async () => {
    await app.b.evaluate(wrongPassword);
    await app.until(shown('lc-row'), 'code field');
    const look = await app.b.evaluate(`({ error: document.getElementById('lerr').textContent,
      hint: ${visible('login-hint')},
      marked: document.getElementById('lp').getAttribute('aria-invalid'),
      offer: ${visible('lc-open')}, passkey: ${visible('btn-passkey')}, focus: document.activeElement?.id })`);
    // After logging out the form speaks the browser's language, which may be either.
    assert.match(look.error, /^(Anmeldung fehlgeschlagen\.|Sign-in failed\.)/);
    // The code row has its own passkey choice; a second one below the form would be one too many.
    assert.deepEqual(
      { ...look, error: '' },
      { error: '', hint: false, marked: 'true', offer: false, passkey: false, focus: 'lp' },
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
