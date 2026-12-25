/**
 * “Resend confirmation link” only belongs to a refusal “address not confirmed”, not to every wrong
 * password.
 *
 * Counter-checks (measured on 03.11.2026):
 *   A  in doLogin back to d.code==='credentials_invalid' → red: “login: wrong password …” and
 *      “login: address not confirmed …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

/** @param {Record<string, unknown>} response */
async function signIn(response) {
  const o = await openUi({ '/v2/auth/login': response }, { loggedIn: false });
  await waitFor(() => o.d.getElementById('login-screen').hidden === false);
  o.d.getElementById('lu').value = 'anna';
  o.d.getElementById('lp').value = 'falsch-falsch';
  o.d.getElementById('btn-login').click();
  await waitFor(() => text(o.d.getElementById('lerr')) !== '');
  return o;
}

test('login: wrong password without confirmation link', async () => {
  const { w, d } = await signIn({
    $status: 401,
    success: false,
    code: 'credentials_invalid',
    error: 'Benutzername oder Passwort falsch',
  });
  try {
    assert.equal(d.querySelector('#lerr [data-click="resendConfirmation"]'), null);
  } finally {
    w.close();
  }
});

test('login: address not confirmed, with confirmation link', async () => {
  const { w, d } = await signIn({
    $status: 403,
    success: false,
    code: 'email_not_confirmed',
    unverified: true,
    error: 'E-Mail-Adresse noch nicht bestätigt',
  });
  try {
    assert.ok(d.querySelector('#lerr [data-click="resendConfirmation"]'));
  } finally {
    w.close();
  }
});
