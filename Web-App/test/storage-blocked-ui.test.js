/**
 * Blocked browser storage (privacy settings, some embedded views): even reading `localStorage` throws a
 * SecurityError. The login page still renders, speaks the browser's language and sends the login.
 *
 * Counter-check (measured 07.12.2026, bundle rebuilt): in public/i18n.js `stored.get('bim_lang')` back
 * to `localStorage.getItem('bim_lang')` → red: “the login page renders …” (the bundle throws at module
 * load, no login form).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('./helpers/ui');

/** Like a browser with storage blocked: the property itself throws. @param {any} w */
function blockStorage(w) {
  for (const name of ['localStorage', 'sessionStorage'])
    Object.defineProperty(w, name, {
      configurable: true,
      get() {
        throw new w.DOMException('The operation is insecure.', 'SecurityError');
      },
    });
}

test('the login page renders and logs in with storage blocked', async () => {
  const { w, d, calls } = await openUi(
    {
      '/v2/auth/login': {
        $status: 401,
        success: false,
        error: 'Benutzername oder Passwort falsch',
        code: 'credentials_invalid',
      },
    },
    { loggedIn: false, browserLanguage: 'de-CH', before: blockStorage },
  );
  try {
    assert.ok(await waitFor(() => d.getElementById('login-screen')?.style.display === 'flex'), 'login form shown');
    assert.equal(d.documentElement.lang, 'de');
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'falsch-falsch-1';
    d.getElementById('btn-login').click();
    assert.ok(await waitFor(() => (d.getElementById('lerr')?.textContent || '').includes('Passwort falsch')));
    assert.equal(calls.filter(a => a.url.includes('/v2/auth/login')).length, 1);
  } finally {
    w.close();
  }
});
