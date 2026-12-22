/**
 * The second-factor code at login on the real bundle in jsdom: the refusal names password and code
 * alike, and the code field is optional and can be opened before the first attempt.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  (07.12.2026) lc back in the required check of loginFieldsFilled → red: “a missing code …”
 *      (no second request: the code is optional, an account without a factor may open the field too)
 *   B  the lc-open click handler without lc.focus() → red: ““I have a code” opens …”
 *   C  (17.12.2026) askSecondFactor() back to the blue hint in #login-hint without formError() → red:
 *      “a missing code …” (no error in #lerr, the password not marked)
 *   D  askSecondFactor() with byId('lc').focus() after showCodeRow(true) → red: “a missing code …”
 *      (the focus left the password)
 *   E  #lc-open hidden again in views/login/login.html → red: “a missing code …” (not offered
 *      from the start)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

/** @param {Element | null | undefined} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('a missing code is an error at the password that names the code too', async () => {
  const { w, d, calls } = await openUi(
    {
      '/v2/auth/login': {
        $status: 401,
        success: false,
        error: 'Benutzername, Passwort oder Code falsch.',
        code: 'second_factor_required',
        second_factor: true,
      },
    },
    { loggedIn: false },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    const logins = () => calls.filter(a => a.url.includes('/v2/auth/login'));
    assert.equal(d.getElementById('lc-open').hidden, false, '“I have a code” is offered from the start');
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'richtig-Passwort-1';
    d.getElementById('btn-login').click();
    await waitFor(() => !d.getElementById('lc-row').hidden);
    assert.equal(logins().length, 1);
    assert.match(text(d.getElementById('lerr')), /^Anmeldung fehlgeschlagen\. .*zweiten Faktor/, 'an error first');
    assert.equal(d.getElementById('lerr').getAttribute('role'), 'alert');
    assert.equal(d.getElementById('login-hint').hidden, true, 'no blue hint besides it');
    assert.equal(d.getElementById('lp').getAttribute('aria-invalid'), 'true', 'the password is marked');
    assert.equal(d.getElementById('lp').value, 'richtig-Passwort-1', 'the password stays');
    assert.equal(d.activeElement?.id, 'lp', 'the focus stays on the password');
    assert.match(text(d.querySelector('label[for="lc"]')), /\(optional\)$/, 'the code field says it is optional');
    assert.equal(d.getElementById('lc-open').hidden, true);

    d.getElementById('btn-login').click();
    await waitFor(() => logins().length === 2);
    assert.equal(JSON.parse(logins()[1].body).code, undefined, 'an empty code field sends no code');
    assert.equal(text(d.getElementById('lc-error')), '');

    // The answer to the second request empties the field again; only then type the code.
    await tick(50);
    d.getElementById('lc').value = '123456';
    d.getElementById('btn-login').click();
    await waitFor(() => logins().length === 3);
    assert.equal(JSON.parse(logins()[2].body).code, '123456');
    await waitFor(() => text(d.getElementById('lerr')));
    assert.equal(
      text(d.getElementById('lerr')),
      'Benutzername, Passwort oder Code falsch.',
      'a refused code is an error',
    );
  } finally {
    w.close();
  }
});

test('“I have a code” opens the field before the first attempt', async () => {
  const { w, d } = await openUi({}, { loggedIn: false });
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    d.getElementById('lc-open').click();
    assert.equal(d.getElementById('lc-row').hidden, false);
    assert.equal(d.activeElement?.id, 'lc', 'the focus goes to the code field');
  } finally {
    w.close();
  }
});

test('first step without a code field: the code is not required', async () => {
  const { w, d, calls } = await openUi(
    {
      '/v2/auth/login': {
        $status: 401,
        success: false,
        error: 'Benutzername oder Passwort falsch',
        code: 'credentials_invalid',
      },
    },
    { loggedIn: false },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'wrong';
    d.getElementById('btn-login').click();
    await waitFor(() => text(d.getElementById('lerr')));
    assert.equal(calls.filter(a => a.url.includes('/v2/auth/login')).length, 1);
    assert.equal(text(d.getElementById('lc-error')), '');
  } finally {
    w.close();
  }
});
