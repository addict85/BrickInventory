/**
 * The step-up dialog of the four account-takeover steps: the UI sends the request, the
 * server names the proof (`step_up`), the dialog asks for exactly that and sends it under
 * the route's field name; a wrong proof asks again with the server's sentence, cancelling
 * sends nothing more. Real bundle in jsdom.
 *
 * Counter-checks (measured 30.11.2026, each alone, bundle rebuilt):
 *   A  in settings.js the account deletion back to a bare api() call → red: “deleting
 *      the account asks for the password …” (no dialog appears)
 *   B  in withStepUp() the password always sent as `password` → red: “the profile sends
 *      the password as password_current”
 *   C  in askProof() the code field shown for `step_up: password` too → red: “… only the
 *      code field” (the password field is hidden)
 *   D  withStepUp() ignores a null proof (cancel) and sends anyway → red: “cancelling …”
 *   E  in askProof() the error written into su-msg again instead of under the field → red:
 *      “a wrong password: …” (no field error appears) and “with a factor: …”
 *   F  in askProof() the focus moved to the confirm button after a refusal → red: “the focus
 *      stays on the password field”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick, view } = require('../helpers/ui');

/** @param {string} code @param {string} stepUp */
const REFUSED = (code, stepUp, error = 'Bitte bestätigen') => ({
  $status: 400,
  success: false,
  code,
  error,
  step_up: stepUp,
});

/** Answers with the refusals in order, then with success; remembers every body.
 * @param {Record<string, unknown>[]} calls
 * @param {ReturnType<typeof REFUSED>[]} refusals
 * @param {object} success
 */
function server(calls, refusals, success) {
  return (/** @type {string} */ _url, /** @type {import('../helpers/ui').UiRequest} */ o) => {
    if (!o?.method || o.method === 'GET') return success;
    calls.push(o.body ? JSON.parse(o.body) : null);
    return refusals[calls.length - 1] ?? success;
  };
}

/** @param {import('../helpers/ui').UiDocument} d */
async function dialogOpen(d) {
  const modal = d.getElementById('stepup-modal');
  assert.ok(await waitFor(() => modal.classList.contains('open')), 'the step-up dialog appears');
  return modal;
}

test('deleting the account asks for the password and sends it', async () => {
  /** @type {Record<string, unknown>[]} */
  const calls = [];
  const { w, d } = await openUi({
    '/v2/auth/account': server(calls, [REFUSED('current_password_required', 'password')], { success: true }),
  });
  try {
    d.getElementById('btn-account-delete').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')));
    d.getElementById('cd-confirm').click();
    await dialogOpen(d);
    assert.equal(d.getElementById('su-pw-wrap').hidden, false, 'the password field is shown');
    assert.equal(d.getElementById('su-code-wrap').hidden, true, 'no code field without a factor');
    d.getElementById('su-pw').value = 'Mein-Passwort-1';
    d.getElementById('su-confirm').click();
    assert.ok(await waitFor(() => calls.length === 2), `${calls.length} request(s)`);
    assert.deepEqual(calls, [{}, { password: 'Mein-Passwort-1' }]);
    assert.equal(d.getElementById('su-pw').value, '', 'the field forgets the password');
  } finally {
    w.close();
  }
});

test('with a factor: only the code field, a wrong code asks again with the reason', async () => {
  /** @type {Record<string, unknown>[]} */
  const calls = [];
  const { w, d } = await openUi({
    '/v2/auth/second-factor': { success: true, active: true, codes_left: 10, old_codes_until: null },
    '/v2/auth/second-factor/codes': server(
      calls,
      [
        REFUSED('second_factor_required', 'second_factor'),
        REFUSED('second_factor_wrong', 'second_factor', 'Der Code stimmt nicht'),
      ],
      { success: true, codes: ['aaaa-bbbb-cccc-dddd'] },
    ),
  });
  try {
    await view(w, 'profile');
    assert.ok(await waitFor(() => d.querySelector('#sf-surface [data-click="newRecoveryCodes"]')));
    d.querySelector('#sf-surface [data-click="newRecoveryCodes"]').click();
    const modal = await dialogOpen(d);
    assert.equal(d.getElementById('su-code-wrap').hidden, false, '… only the code field');
    assert.equal(d.getElementById('su-pw-wrap').hidden, true, '… only the code field');
    d.getElementById('su-code').value = ' 123456 ';
    d.getElementById('su-confirm').click();
    assert.ok(await waitFor(() => calls.length === 2));
    assert.ok(
      await waitFor(
        () => modal.classList.contains('open') && /stimmt nicht/.test(d.getElementById('su-code-error').textContent),
      ),
    );
    d.getElementById('su-code').value = 'aaaa-bbbb-cccc-eeee';
    d.getElementById('su-confirm').click();
    assert.ok(await waitFor(() => calls.length === 3));
    assert.deepEqual(calls, [{}, { code: '123456' }, { code: 'aaaa-bbbb-cccc-eeee' }]);
  } finally {
    w.close();
  }
});

test('a wrong password: the explanation stays, the refusal stands under the field, the focus stays there', async () => {
  /** @type {Record<string, unknown>[]} */
  const calls = [];
  const { w, d } = await openUi({
    '/v2/auth/account': server(
      calls,
      [
        REFUSED('current_password_required', 'password'),
        REFUSED('current_password_wrong', 'password', 'Aktuelles Passwort falsch'),
      ],
      { success: true },
    ),
  });
  try {
    d.getElementById('btn-account-delete').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')));
    d.getElementById('cd-confirm').click();
    const modal = await dialogOpen(d);
    const explanation = d.getElementById('su-msg').textContent;
    assert.equal(d.getElementById('su-pw-error').hidden, true, 'no error before the first attempt');
    d.getElementById('su-pw').value = 'falsch';
    d.getElementById('su-confirm').click();
    assert.ok(await waitFor(() => calls.length === 2));
    const error = d.getElementById('su-pw-error');
    assert.ok(await waitFor(() => modal.classList.contains('open') && !error.hidden));
    assert.equal(d.getElementById('su-msg').textContent, explanation, 'the explanation stays …');
    assert.equal(
      error.textContent,
      'Passwort stimmt nicht. Bitte nochmals eingeben.',
      'the refusal stands under the password field',
    );
    const field = d.getElementById('su-pw');
    assert.equal(field.getAttribute('aria-invalid'), 'true');
    assert.equal(field.getAttribute('aria-describedby'), 'su-pw-error');
    assert.ok(await waitFor(() => d.activeElement === field), 'the focus stays on the password field');
    d.getElementById('su-cancel').click();
  } finally {
    w.close();
  }
});

test('the profile sends the password as password_current; cancelling sends nothing more', async () => {
  /** @type {Record<string, unknown>[]} */
  const calls = [];
  const { w, d } = await openUi({
    '/v2/auth/profile': server(calls, [REFUSED('current_password_required', 'password')], {
      success: true,
      user: {
        id: 1,
        username: 'anna',
        email: 'anna@alt.example',
        first_name: null,
        last_name: null,
        email_verified: true,
        new_email: null,
      },
    }),
  });
  try {
    d.getElementById('prof-user').value = 'anna';
    d.getElementById('prof-email').value = 'anna@neu.example';
    d.getElementById('btn-sav-prof').click();
    await dialogOpen(d);
    d.getElementById('su-pw').value = 'Mein-Passwort-1';
    d.getElementById('su-confirm').click();
    assert.ok(await waitFor(() => calls.length === 2));
    assert.equal(calls[1].password_current, 'Mein-Passwort-1');
    assert.equal('password' in calls[1], false);

    calls.length = 0;
    d.getElementById('btn-sav-prof').click();
    await dialogOpen(d);
    d.getElementById('su-cancel').click();
    await tick(50);
    assert.equal(calls.length, 1, 'cancelling sends no second request');
  } finally {
    w.close();
  }
});
