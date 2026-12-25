/**
 * The login takes a second or two (password hashing). Meanwhile the button says so: its label changes to
 * "Anmelden…", it carries aria-busy and stays fully visible instead of fading like a disabled button.
 *
 * Counter-checks (measured 06.12.2026, each alone, bundle rebuilt):
 *   A  doLogin() with buttonBusy(b) without the running label → red: “the button reports the running
 *      login” (label „Sign in“)
 *   B  rule .btn.occupied:disabled removed from styles.css → red: same place (opacity 0.5)
 *   C  buttonBusy() without aria-busy → red: same place
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

/** @param {string} id */
// After sign-in the login screen leaves the page (parkLoginScreen): a missing element is not shown.
const shown = id => `(e => !!e && getComputedStyle(e).display !== 'none')(document.getElementById('${id}'))`;

test('login button while signing in', { timeout: 180_000 }, async t => {
  const name = `anmeldelast_${process.pid}`;
  const app = await startApp(t, {
    name,
    holding: (db, uid) => db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]),
    // The real answer, a second later: long enough to look at the button.
    intercept: [{ pattern: '*/api/v2/auth/login*', contains: '/api/v2/auth/login', delay: 1500 }],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until } = app;
  await b.evaluate(`window.__alt = true; document.getElementById('btn-logout').click(); true`);
  await until(`!window.__alt && ${shown('login-screen')}`, 'sign-in form');

  await t.test('the button reports the running login', async () => {
    const button = `(() => { const k = document.getElementById('btn-login');
      return { text: k.textContent.trim(), busy: k.getAttribute('aria-busy'), opacity: getComputedStyle(k).opacity }; })()`;
    const idle = await b.evaluate(button);
    await b.evaluate(`document.getElementById('lu').value = ${JSON.stringify(name)};
      document.getElementById('lp').value = 'app-Passwort-1';
      document.getElementById('btn-login').click(); true`);
    const running = await b.evaluate(button);
    // After logging out the form speaks the browser's language, which may be either.
    const during = /** @type {Record<string, string>} */ ({ Anmelden: 'Anmelden…', 'Sign in': 'Signing in…' })[
      idle.text
    ];
    assert.deepEqual(idle, { text: idle.text, busy: null, opacity: '1' });
    assert.deepEqual(running, { text: during, busy: 'true', opacity: '1' });
    await until(`${shown('app')} && !${shown('login-screen')}`, 'signed in', 300);
  });
});
