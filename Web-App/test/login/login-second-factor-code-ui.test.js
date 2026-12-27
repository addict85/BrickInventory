/**
 * The second-factor code at login on the real bundle in jsdom: the refusal names password and code
 * alike, and the code field is optional and can be opened before the first attempt.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  (07.12.2026) lc back in the required check of loginFieldsFilled → red: “without a code …”
 *      (no second request: the code is optional, an account without a factor may open the field too)
 *   B  the lc-open click handler without lc.focus() → red: ““I have a code” opens …”
 *   C  (17.12.2026) askSecondFactor() back to the blue hint in #login-hint without formError() → red:
 *      “without a code …” (no error in #lerr, the password not marked)
 *   D  askSecondFactor() always at 'lp' → red: “without a code …” (the cursor not in the code field)
 *   F  rememberCodeUsed() not called → red: “after a sign-in with a code …”
 *   E  #lc-open hidden again in views/login/login.html → red: “without a code …” (not offered
 *      from the start)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

/** @param {Element | null | undefined} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('without a code the refusal names both causes, and the cursor goes to the code field first', async () => {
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
    assert.match(
      text(d.getElementById('lerr')),
      /zweiten Faktor.*Sonst prüfe Benutzername und Passwort/,
      'both causes, neither claimed',
    );
    assert.equal(d.getElementById('lerr').getAttribute('role'), 'alert');
    assert.equal(d.getElementById('login-hint').hidden, true, 'no blue hint besides it');
    assert.equal(
      d.getElementById('lc').getAttribute('aria-describedby').includes('lerr'),
      true,
      'read out at the code',
    );
    assert.equal(d.getElementById('lp').value, 'richtig-Passwort-1', 'the password stays');
    assert.equal(d.activeElement?.id, 'lc', 'the cursor stands in the code field');
    assert.match(text(d.querySelector('label[for="lc"]')), /\(optional\)$/, 'the code field says it is optional');
    assert.equal(d.getElementById('lc-open').hidden, true);

    d.getElementById('btn-login').click();
    await waitFor(() => logins().length === 2);
    assert.equal(JSON.parse(logins()[1].body).code, undefined, 'an empty code field sends no code');
    assert.equal(text(d.getElementById('lc-error')), '');

    await waitFor(() => d.activeElement?.id === 'lp');
    assert.equal(d.activeElement?.id, 'lp', 'left empty: back to the password');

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

test('after a sign-in with a code the field stands open on this device', async () => {
  const { w, d } = await openUi(
    { '/v2/auth/login': { success: true, cookie_missing: true, user: { id: 1, username: 'anna', is_admin: false } } },
    { loggedIn: false },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    d.getElementById('lc-open').click();
    for (const [id, value] of [
      ['lu', 'anna'],
      ['lp', 'right-Password-1'],
      ['lc', '123456'],
    ])
      d.getElementById(id).value = value;
    d.getElementById('btn-login').click();
    assert.ok(
      await waitFor(() => !d.getElementById('login-hint').hidden),
      'the sign-in without a cookie returns to the form',
    );
    assert.equal(d.getElementById('lc-row').hidden, false, 'the code field stays open');
    d.getElementById('lu').value = 'bert';
    d.getElementById('lu').dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(d.getElementById('lc-row').hidden, false, 'another name does not close it');
  } finally {
    w.close();
  }
});
