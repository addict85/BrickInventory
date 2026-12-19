/**
 * The login form only offers methods the server can do: without a passkey
 * address no passkey button, without mail sending no „Passwort vergessen?“.
 * If the information is missing (older server), everything stays as before. The form is
 * a <main>, so that screen readers find a main region there.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  the two new lines removed in checkRegistrationEnabled() → red:
 *      “the server can do neither” (passkey button and link visible)
 *   B  link hidden even without information (hidden = !d.passwort_vergessen) → red:
 *      “older server without the information”
 *   C  #login-screen again <div> → all three red (no main)
 *   D  (02.12.2026) passkeyLogin() asking for a 'second_factor' assertion → red: “after a refused
 *      login the passkey in the code row signs in without the password”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

// jsdom knows no passkeys; this way the form sees a browser that can do them.
/** @param {import('../helpers/ui').UiWindow} w */
const withPasskeys = w => {
  w.PublicKeyCredential = () => {};
  Object.defineProperty(w, 'isSecureContext', { value: true });
  Object.defineProperty(w.navigator, 'credentials', { value: {} });
};

/** @param {Record<string, boolean>} status */
async function mask(status) {
  const o = await openUi({ '/v2/auth/registration-status': status }, { loggedIn: false, before: withPasskeys });
  await waitFor(() => o.calls.some(a => a.url.includes('registration-status')));
  await waitFor(() => false, 100);
  const d = o.d;
  const r = {
    passkey: !d.getElementById('btn-passkey').hidden,
    forget: !d.getElementById('link-forgot').hidden,
    register: !d.getElementById('link-register-wrap').hidden,
    main: d.querySelector('main#login-screen') !== null,
  };
  o.w.close();
  return r;
}

test('the server can do neither', async () => {
  assert.deepEqual(await mask({ enabled: true, passkey: false, forgot_password: false }), {
    passkey: false,
    forget: false,
    register: true,
    main: true,
  });
});

test('the server can do both', async () => {
  assert.deepEqual(await mask({ enabled: false, passkey: true, forgot_password: true }), {
    passkey: true,
    forget: true,
    register: false,
    main: true,
  });
});

test('older server without the information', async () => {
  assert.deepEqual(await mask({ enabled: false }), {
    passkey: true,
    forget: true,
    register: false,
    main: true,
  });
});

// The code row's „Passkey statt Code verwenden“ is then the only passkey button (the one below the
// form hides). A passkey is a factor of its own: it must also work when the password was the
// mistake, which a passkey checked as a second factor next to that password could not.
test('after a refused login the passkey in the code row signs in without the password', async () => {
  const o = await openUi(
    {
      '/v2/auth/registration-status': { enabled: false, passkey: true, forgot_password: true },
      '/v2/auth/login': {
        $status: 401,
        success: false,
        error: 'Passwort falsch oder Code nötig',
        code: 'second_factor_required',
        second_factor: true,
        passkey: true,
      },
      '/v2/auth/passkey/login/options': {
        $status: 400,
        success: false,
        code: 'passkey_without_domain',
        error: 'stop here',
      },
    },
    { loggedIn: false, before: withPasskeys },
  );
  const { d, calls } = o;
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'falsch-falsch-1';
    d.getElementById('btn-login').click();
    assert.ok(await waitFor(() => !d.getElementById('lc-open').hidden), 'no “I have a code”');
    d.getElementById('lc-open').click();
    assert.ok(await waitFor(() => !d.getElementById('lc-passkey').hidden), 'no passkey in the code row');
    d.getElementById('lc-passkey').click();
    const options = () => calls.filter(a => a.url.includes('/v2/auth/passkey/login/options'));
    assert.ok(await waitFor(() => options().length === 1), 'no passkey request');
    assert.deepEqual(JSON.parse(options()[0].body), { purpose: 'login' });
  } finally {
    o.w.close();
  }
});
