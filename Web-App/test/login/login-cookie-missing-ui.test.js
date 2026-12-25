/**
 * Login when the server does not set the session cookie, on the real bundle in jsdom: the app stays closed and says why
 * instead of “expired”, and a confirmed cookie turns a 401 into “expired”.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  doLogin() without the branch d.keks_fehlt → red: “server reports keks_fehlt: the app stays closed,
 *      hint instead of "expired"” (app opens and loads without session)
 *   B  withoutHttps() only with isSecureContext (without location.protocol) → red: “older server without
 *      the information, http://localhost: the cookie hint anyway” („Sitzung abgelaufen“)
 *   C  sessionEnded without !_cookieSet → red: “server confirms the cookie (keks_fehlt: false): a 401 means
 *      expired” (cookie hint instead of „abgelaufen“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const COOKIE_MISSING =
  /^Anmeldung erfolgreich, aber der Browser hat sie nicht behalten, weil die Verbindung nicht verschlüsselt ist\./;
const WITHOUT_SESSION = { $status: 401, success: false, error: 'Nicht angemeldet', code: 'not_signed_in' };

/** @param {{ sicher: boolean, url?: string, login: object, afterwards?: object }} f */
async function signIn(f) {
  let signedIn = false;
  const o = await openUi(
    {
      '/v2/auth/login': () => {
        signedIn = true;
        return f.login;
      },
      ...(f.afterwards
        ? {
            '/v2/sets': () => (signedIn ? f.afterwards : { success: true, sets: [], count: 0, total: 0, themes: [] }),
            '/v2/stats': () => (signedIn ? f.afterwards : { success: true, stats: {} }),
          }
        : {}),
    },
    {
      loggedIn: false,
      url: f.url,
      before: w => Object.defineProperty(w, 'isSecureContext', { value: f.sicher }),
    },
  );
  await waitFor(() => typeof o.d.getElementById('btn-login')?.onclick === 'function');
  o.d.getElementById('lu').value = 'anna';
  o.d.getElementById('lp').value = 'richtig-richtig';
  o.d.getElementById('btn-login').click();
  await waitFor(() => signedIn && !o.d.getElementById('login-hint').hidden);
  return o;
}

test('login without a set session cookie', async t => {
  await t.test('server reports keks_fehlt: the app stays closed, hint instead of "expired"', async () => {
    const { w, d, calls } = await signIn({
      sicher: true,
      url: 'https://localhost/',
      login: { success: true, user: { id: 1, username: 'anna', is_admin: false }, cookie_missing: true },
    });
    try {
      assert.match(text(d.getElementById('login-hint')), COOKIE_MISSING);
      assert.equal(d.getElementById('app').hidden, true, 'App opened');
      assert.equal(d.getElementById('login-screen').hidden, false);
      assert.equal(d.getElementById('lu').value, 'anna', 'Name stays');
      assert.equal(d.getElementById('lp').value, '', 'Password does not stay');
      const later = calls.slice(calls.findIndex(a => a.url.includes('/v2/auth/login')));
      assert.equal(later.filter(a => a.url.includes('/v2/sets')).length, 0, 'Collection requested without a session');
    } finally {
      w.close();
    }
  });
  await t.test('server confirms the cookie (keks_fehlt: false): a 401 means expired', async () => {
    const { w, d } = await signIn({
      sicher: true,
      login: { success: true, user: { id: 1, username: 'anna', is_admin: false }, cookie_missing: false },
      afterwards: WITHOUT_SESSION,
    });
    try {
      assert.match(text(d.getElementById('login-hint')), /Sitzung abgelaufen/);
    } finally {
      w.close();
    }
  });
  await t.test('older server without the information, http://localhost: the cookie hint anyway', async () => {
    const { w, d } = await signIn({
      sicher: true,
      login: {
        $contractViolating: 'älterer Server ohne keks_fehlt',
        success: true,
        user: { id: 1, username: 'anna', is_admin: false },
      },
      afterwards: WITHOUT_SESSION,
    });
    try {
      assert.match(text(d.getElementById('login-hint')), COOKIE_MISSING);
    } finally {
      w.close();
    }
  });
});
