/**
 * The server answers every failed login without a code alike, for accounts with and without a second
 * factor (no hint which names have one). The page therefore says only “username, password or code
 * wrong”; the code field waits behind “I have a code”. Whoever has no factor never sees it and signs in
 * with the right password.
 *
 * Counter-checks (measured 07.12.2026, each alone, bundle rebuilt):
 *   A  askSecondFactor() opening the code row right away (showCodeRow(true)) → red: “a wrong password
 *      names no factor …” (code field shown)
 *   B  askSecondFactor() back to the server's sentence (d.error) without a code → red: “a wrong password
 *      names no factor …” (“Bitte den Code aus der Authenticator-App eingeben.”)
 *   C  rule #btn-passkey[data-code-asked] removed from styles.css → red: ““I have a code” opens the
 *      field …” (two passkey buttons)
 *   D  showCodeRow() no longer hides #lc-open → red: ““I have a code” opens …” and “a corrected name
 *      closes …”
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

  await t.test('a wrong password names no factor and keeps the code field closed', async () => {
    await app.b.evaluate(wrongPassword);
    await app.until(visible('lc-open'), '“I have a code”');
    const look = await app.b.evaluate(`({ error: document.getElementById('lerr').textContent,
      code: ${shown('lc-row')}, passkey: ${visible('btn-passkey')}, focus: document.activeElement?.id })`);
    // After logging out the form speaks the browser's language, which may be either.
    assert.match(look.error, /^(Benutzername, Passwort oder Code falsch\.|Wrong username, password or code\.)$/);
    assert.deepEqual({ ...look, error: '' }, { error: '', code: false, passkey: true, focus: 'lp' });
  });

  await t.test('“I have a code” opens the field with its own passkey choice', async () => {
    await app.b.evaluate(`document.getElementById('lc-open').click(); true`);
    await app.until(shown('lc-row'), 'code field');
    assert.equal(await app.b.evaluate(`document.activeElement?.id`), 'lc');
    assert.equal(await app.b.evaluate(visible('lc-open')), false);
    // The code row has its own passkey choice; a second one below the form would be one too many.
    assert.equal(await app.b.evaluate(visible('btn-passkey')), false, 'two passkey buttons');
  });

  await t.test('a corrected name closes the code field and the offer', async () => {
    await app.b.evaluate(wrongPassword);
    await app.until(`document.getElementById('lerr').textContent !== ''`, 'refusal');
    assert.equal(await app.b.evaluate(shown('lc-row')), true, 'an open code field stays open');
    await app.b.evaluate(`(() => { const u = document.getElementById('lu');
      u.value = 'ohnefaktor_${process.pid}'; u.dispatchEvent(new Event('input')); return true; })()`);
    await app.until(`!(${shown('lc-row')})`, 'code field gone');
    assert.equal(await app.b.evaluate(visible('lc-open')), false);
    assert.equal(await app.b.evaluate(visible('btn-passkey')), true);
  });

  await t.test('signs in with the right password, no code asked', async () => {
    await app.b.evaluate(wrongPassword);
    await app.until(visible('lc-open'), '“I have a code”');
    await app.b.evaluate(`document.getElementById('lp').value = 'app-Passwort-1';
      document.getElementById('btn-login').click(); true`);
    await app.until(`${shown('app')} && !${shown('login-screen')}`, 'signed in', 300);
  });
});
