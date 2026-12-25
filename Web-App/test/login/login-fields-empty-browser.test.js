/**
 * After logging out and after the end of the session no password stands in the
 * login field any more, and the expiry reports exactly once: as a hint in the
 * login card, without an error toast of the lists behind it.
 *
 * Counter-checks (measured 04.11.2026, each on its own):
 *   A  the clearing of #lp removed in showLogin() → red: both subcases
 *      („das Passwort steht noch im Feld“)
 *   B  in listLoadError() the line for status 401 removed and in toast()
 *      the filter for 401 messages → red: “session expired” (error toast
 *      „Nicht angemeldet …“ next to the hint)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const fields = `({ lu: document.getElementById('lu').value, lp: document.getElementById('lp').value,
  lc: document.getElementById('lc').value, mask: getComputedStyle(document.getElementById('login-screen')).display,
  hint: document.getElementById('login-hint').hidden ? '' : document.getElementById('login-hint').textContent,
  error: [...document.querySelectorAll('#toasts .toast.error')].map(t => t.textContent) })`;

test('login fields after the session expired and after logout', { timeout: 180_000 }, async t => {
  const app = await startApp(t, { name: `ablauf_${process.pid}`, holding: patternCollection });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  // Signed in, the login screen leaves the page (parkLoginScreen); it is shown once it is back and visible.
  const mask = `(e => !!e && getComputedStyle(e).display !== 'none')(document.getElementById('login-screen'))`;

  await t.test('session expired: name stays, password gone, exactly one message', async () => {
    assert.equal(
      await app.b.evaluate(`document.getElementById('lp')`),
      null,
      'Precondition: signed in, the form with the password left the page',
    );
    // A request still running from the start writes its session back via upsert (connect-pg-simple set()),
    // so the deleted row would come back and no 401 would ever arrive.
    await app.settle();
    await app.db.run(`DELETE FROM user_sessions`);
    // Two views in the same beat: the collection reloads while the parts already get 401.
    await app.b.evaluate(`document.querySelector('.ntab[data-tab="finance"]').click();
      document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
    await app.until(mask, 'Sign-in form after 401');
    // The second 401 is answered too and its hint drawn.
    await app.settle();
    const f = await app.b.evaluate(fields);
    assert.equal(f.lp, '', 'the password is still in the field');
    assert.match(f.lu, /^ablauf_/, 'the name stays for a quick sign-in again');
    assert.match(f.hint, /Sitzung abgelaufen/);
    assert.deepEqual(f.error, [], 'Error toast next to the hint');
  });

  await t.test('logout clears name, password and code', async () => {
    // Admins need the second factor; the first code went to the first login.
    await app.b.evaluate(`document.getElementById('lp').value = 'app-Passwort-1';
      document.getElementById('lc').value = ${JSON.stringify(app.furtherCodes[0])};
      document.getElementById('btn-login').click(); true`);
    await app.until(`getComputedStyle(document.getElementById('app')).display !== 'none'`, 'signed in again', 300);
    assert.equal(
      await app.b.evaluate(`document.getElementById('login-hint')?.hidden ?? true`),
      true,
      'Hint disappears with the sign-in',
    );
    // Logging out reloads the page: name, password and code start empty.
    await app.b.evaluate(`window.__alt = true; document.getElementById('btn-logout').click(); true`);
    await app.until(`!window.__alt && ${mask}`, 'Anmeldemaske');
    const f = await app.b.evaluate(fields);
    assert.equal(f.lp, '', 'the password is still in the field');
    assert.equal(f.lc, '', 'the code is still in the field');
    assert.equal(f.lu, '', 'the name is still in the field');
    assert.equal(f.hint, '', 'no expiry hint after signing out oneself');
  });
});
