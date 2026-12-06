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
 *   C  (02.12.2026) rule #btn-passkey[data-code-asked] removed from styles.css → red: “a wrong
 *      password shows the optional code field” (two passkey buttons)
 *   D  (02.12.2026) showCodeRow(false) no longer drops the attribute → red: “a corrected name brings
 *      back the passkey button”
 *   E  (06.12.2026) .lc-status back to color:var(--r700) → red: “a wrong password shows the optional
 *      code field” (status colour differs from the body text)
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

  // The test server has no passkey domain; the button stands in for a server that has one.
  await app.until(`document.getElementById('login-screen').dataset.loginMethods === 'loaded'`, 'login methods');
  await app.b.evaluate(`document.getElementById('btn-passkey').hidden = false; true`);
  const passkeyButton = `document.getElementById('btn-passkey').checkVisibility()`;

  await t.test('a wrong password shows the optional code field', async () => {
    assert.equal(await app.b.evaluate(passkeyButton), true, 'passkey button missing before the attempt');
    await app.b.evaluate(`document.getElementById('lu').value = 'ohnefaktor_${process.pid}';
      document.getElementById('lp').value = 'falsch-falsch-1';
      document.getElementById('btn-login').click(); true`);
    await app.until(shown('lc-row'), 'code field');
    const status = await app.b.evaluate(`document.getElementById('lc-status').textContent`);
    // After logging out the form speaks the browser's language, which may be either.
    assert.match(status, /Code aus der Authenticator-App eingeben|Enter the code from your authenticator app/);
    assert.match(status, /Dann Passwort prüfen|Then check your password/);
    // A next step, not an error: body colour, no red password field, focus on the code.
    const look = await app.b.evaluate(`(() => {
      const st = getComputedStyle(document.getElementById('lc-status'));
      return { color: st.color, body: getComputedStyle(document.body).color,
        invalid: document.getElementById('lp').getAttribute('aria-invalid'), focus: document.activeElement?.id };
    })()`);
    assert.deepEqual(look, { color: look.body, body: look.body, invalid: null, focus: 'lc' });
    // The code row has its own passkey choice; a second one below the form would be one too many.
    assert.equal(await app.b.evaluate(passkeyButton), false, 'two passkey buttons');
  });

  await t.test('a corrected name brings back the passkey button', async () => {
    await app.b.evaluate(`(() => { const u = document.getElementById('lu');
      u.value = 'ohnefaktor_${process.pid}'; u.dispatchEvent(new Event('input')); return true; })()`);
    await app.until(`!(${shown('lc-row')})`, 'code field gone');
    assert.equal(await app.b.evaluate(passkeyButton), true);
    await app.b.evaluate(`document.getElementById('lp').value = 'falsch-falsch-1';
      document.getElementById('btn-login').click(); true`);
    await app.until(shown('lc-row'), 'code field again');
  });

  await t.test('signs in with the code field left empty', async () => {
    await app.b.evaluate(`document.getElementById('lp').value = 'app-Passwort-1';
      document.getElementById('lc').value = '';
      document.getElementById('btn-login').click(); true`);
    await app.until(`${shown('app')} && !${shown('login-screen')}`, 'signed in', 300);
  });
});
