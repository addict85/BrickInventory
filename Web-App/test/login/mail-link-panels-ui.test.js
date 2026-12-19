/**
 * The login page's panels for links from mails (views/login/session.js): confirming an address names
 * the account before the click, also when a session is open, and resetting the password checks both
 * fields before it sends the token.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  showConfirmationTarget() no longer puts the account into the button → red: “the link names its
 *      account, the click confirms and leads to the login”
 *   B  the btn-verify handler skips confirmedSignedIn() when signed in → red: “signed in, a foreign
 *      account's link is named as such and confirming opens the app”
 *   C  in the btn-reset handler the mismatch check removed → red: “reset: different passwords are
 *      named, the right ones send the token”
 *   D  resendConfirmation() sends without an address → red: “resending a confirmation needs the
 *      address”
 * Counter-check (each alone, bundle rebuilt):
 *   E  reset-pass back to a bare input with the rule in its label (views/login/login.html) → red:
 *      “reset and registration: every new password can be shown, the rule is its hint”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, SIGNED_IN } = require('../helpers/ui');

const VERIFY = 'http://localhost/verify#token=mail-token-1';

test('the link names its account, the click confirms and leads to the login', async () => {
  const { w, d, calls } = await openUi(
    {
      '/v2/auth/confirm-email/preview': { success: true, username: 'ben' },
      '/v2/auth/confirm-email': { success: true },
    },
    { loggedIn: false, url: VERIFY },
  );
  try {
    const button = d.getElementById('btn-verify');
    assert.ok(await waitFor(() => !button.disabled && button.textContent.includes('ben')), button.textContent);
    assert.match(d.getElementById('verify-target').textContent, /ben/);
    assert.equal(w.location.hash, '', 'the token leaves the address');
    button.click();
    assert.ok(await waitFor(() => d.getElementById('verified-msg').hidden === false), 'confirmed');
    assert.equal(d.getElementById('panel-login').hidden, false, 'on to the login');
    const sent = calls.find(c => c.url.endsWith('/v2/auth/confirm-email'));
    assert.ok(sent);
    assert.deepEqual(JSON.parse(sent.body), { token: 'mail-token-1' });
  } finally {
    w.close();
  }
});

test("signed in, a foreign account's link is named as such and confirming opens the app", async () => {
  // A session is open (/auth/me signed in); openUi waits for the app only when loggedIn is not false.
  const o = await openUi(
    {
      '/v2/auth/me': SIGNED_IN['/v2/auth/me'],
      '/v2/auth/confirm-email/preview': { success: true, username: 'ben' },
      '/v2/auth/confirm-email': { success: true },
      '/v2/auth/profile': { success: true, user: { username: 'anna', new_email: null } },
    },
    { loggedIn: false, url: VERIFY },
  );
  try {
    const target = o.d.getElementById('verify-target');
    assert.ok(
      await o.waitFor(() => /anna/.test(target.textContent) && /ben/.test(target.textContent)),
      target.textContent,
    );
    assert.equal(o.d.getElementById('app').hidden, true, 'confirmation first, then the app');
    assert.equal(o.d.getElementById('link-verify-to-login').textContent, '← Zurück zur Sammlung');
    o.d.getElementById('btn-verify').click();
    assert.ok(await o.waitFor(() => o.d.getElementById('app').hidden === false), 'the app opens');
    assert.match(o.d.getElementById('toasts').textContent, /E-Mail-Adresse bestätigt/);
  } finally {
    o.w.close();
  }
});

test('reset: different passwords are named, the right ones send the token', async () => {
  const { w, d, calls } = await openUi(
    { '/v2/auth/reset-password': { success: true, message: 'ok' } },
    { loggedIn: false, url: 'http://localhost/reset-password#token=reset-token-7' },
  );
  try {
    assert.ok(await waitFor(() => d.getElementById('panel-reset').hidden === false), 'the reset panel');
    d.getElementById('reset-pass').value = 'Lang-genug-2026!';
    d.getElementById('reset-pass2').value = 'Lang-genug-2027!';
    d.getElementById('btn-reset').click();
    assert.ok(await waitFor(() => d.getElementById('reset-err').hidden === false), 'mismatch named');
    assert.equal(d.getElementById('reset-pass2').getAttribute('aria-invalid'), 'true');
    assert.ok(!calls.some(c => c.url.includes('reset-password')), 'nothing sent');
    d.getElementById('reset-pass2').value = 'Lang-genug-2026!';
    d.getElementById('btn-reset').click();
    assert.ok(await waitFor(() => d.getElementById('reset-success').hidden === false), 'done');
    assert.equal(d.getElementById('reset-success').textContent, 'Passwort geändert. Du kannst dich jetzt anmelden.');
    const sent = calls.find(c => c.url.includes('reset-password'));
    assert.ok(sent);
    assert.deepEqual(JSON.parse(sent.body), { token: 'reset-token-7', password: 'Lang-genug-2026!' });
  } finally {
    w.close();
  }
});

test('resending a confirmation needs the address', async () => {
  const { w, d, calls } = await openUi(
    {
      '/v2/auth/login': {
        $status: 403,
        success: false,
        code: 'email_not_confirmed',
        error: 'Bitte bestätige zuerst deine E-Mail-Adresse.',
      },
      '/v2/auth/resend-confirmation': { success: true, message: 'Falls es das Konto gibt, ist eine Mail unterwegs.' },
    },
    { loggedIn: false },
  );
  try {
    await waitFor(() => d.getElementById('panel-login').hidden === false);
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'irgendwas';
    d.getElementById('btn-login').click();
    const link = await waitFor(() => d.querySelector('[data-click="resendConfirmation"]'));
    assert.ok(link, 'the refusal offers a new mail');
    d.querySelector('[data-click="resendConfirmation"]').click();
    assert.ok(
      await waitFor(() => d.getElementById('toasts').textContent.includes('E-Mail-Adresse statt')),
      'asks for it',
    );
    assert.equal(d.activeElement?.id, 'lu');
    assert.ok(!calls.some(c => c.url.includes('resend-confirmation')), 'nothing sent');
    d.getElementById('lu').value = 'anna@example.org';
    d.querySelector('[data-click="resendConfirmation"]').click();
    assert.ok(await waitFor(() => d.getElementById('toasts').textContent.includes('Mail unterwegs')), 'sent');
    const sent = calls.find(c => c.url.includes('resend-confirmation'));
    assert.ok(sent);
    assert.deepEqual(JSON.parse(sent.body), { email: 'anna@example.org' });
  } finally {
    w.close();
  }
});

test('reset and registration: every new password can be shown, the rule is its hint', async () => {
  const { w, d } = await openUi({}, { loggedIn: false, url: 'http://localhost/reset-password#token=reset-token-8' });
  try {
    assert.ok(await waitFor(() => d.getElementById('panel-reset').hidden === false), 'the reset panel');
    for (const id of ['reset-pass', 'reset-pass2', 'reg-pass', 'reg-pass2']) {
      const toggle = d.querySelector(`[data-click="toggleSecret"][data-arg="${id}"]`);
      assert.ok(toggle, `${id} without “show password”`);
      toggle.click();
      assert.equal(d.getElementById(id).type, 'text', `${id} shown`);
    }
    const rule = d.getElementById(d.getElementById('reset-pass').getAttribute('aria-describedby') ?? '');
    assert.match(rule?.textContent ?? '', /Mindestens 12 Zeichen/);
    assert.equal(d.querySelector('label[for="reset-pass"]').textContent, 'Neues Passwort');
  } finally {
    w.close();
  }
});
