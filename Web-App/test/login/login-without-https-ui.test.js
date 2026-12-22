/**
 * The login without HTTPS on the real bundle in jsdom: up front only „unverschlüsselt“, the operator
 * hint only when the cookie is missing, and only an administrator is told the server setting.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  auth.without_https again with COOKIE_SECURE=0 → red: “without HTTPS: up front …” (operator hint
 *      up front)
 *   B  operatorNote() without <details> (admin text inline) → red: “without HTTPS: an administrator …”
 *   C  login() again with tText('auth.cookie_missing_admin') for everyone → red: “without HTTPS: up
 *      front …” (COOKIE_SECURE shown to an account that is no administrator); the reverse,
 *      tText('auth.cookie_missing') for everyone → red: “without HTTPS: an administrator gets the server
 *      setting”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {Element | null | undefined} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('without HTTPS: up front only "unencrypted", the operator hint only with a missing cookie', async () => {
  const { w, d } = await openUi(
    {
      '/v2/auth/login': {
        success: true,
        user: { id: 1, username: 'anna', is_admin: false },
        cookie_missing: true,
      },
    },
    { loggedIn: false, url: 'http://192.168.1.20/' },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    const upfront = d.getElementById('login-without-https');
    assert.equal(upfront.hidden, false);
    assert.equal(text(upfront), 'Verbindung unverschlüsselt: Passwort und Sitzung gehen ungeschützt durchs Netz.');
    assert.doesNotMatch(text(d.getElementById('login-screen')), /COOKIE_SECURE/);
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'richtig-Passwort-1';
    d.getElementById('btn-login').click();
    await waitFor(() => !d.getElementById('login-hint').hidden);
    // Not an administrator: no server setting, only who can help.
    assert.doesNotMatch(text(d.getElementById('login-hint')), /COOKIE_SECURE|README/);
    assert.match(text(d.getElementById('login-hint')), /wende dich an die Person, die BrickInventory betreibt/);
  } finally {
    w.close();
  }
});

test('without HTTPS: an administrator gets the server setting to change', async () => {
  const { w, d } = await openUi(
    {
      '/v2/auth/login': { success: true, user: { id: 1, username: 'admin', is_admin: true }, cookie_missing: true },
    },
    { loggedIn: false, url: 'http://192.168.1.20/' },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    d.getElementById('lu').value = 'admin';
    d.getElementById('lp').value = 'richtig-Passwort-1';
    d.getElementById('btn-login').click();
    await waitFor(() => !d.getElementById('login-hint').hidden);
    assert.match(text(d.getElementById('login-hint')), /COOKIE_SECURE=0/);
    // The sentence everyone reads first; the server setting folded away below it.
    const folded = d.querySelector('#login-hint details');
    assert.ok(folded && !folded.open, 'the operator detail is folded');
    assert.match(text(folded), /COOKIE_SECURE=0/);
    assert.match(text(d.getElementById('login-hint')), /wende dich an die Person, die BrickInventory betreibt/);
  } finally {
    w.close();
  }
});
