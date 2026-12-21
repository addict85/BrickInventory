/**
 * Login card in jsdom: switching between login, registration and „Passwort vergessen“ puts
 * the focus into the first field (before, it stood on BODY), „Passwort vergessen“ is called that, explains itself and
 * submits with Enter.
 *
 * Counter-checks (measured 16.11.2026, each on its own, bundle rebuilt):
 *   A  the focus part deleted in showPanel() → red: “focus when switching” (BODY instead of forgot-email)
 *   B  #forgot-form again <div> instead of <form> → red: „Enter sendet ab“ (no POST forgot-password)
 *   C  reset.title again „Neues Passwort“ → red: “forgot password: title, explanation and Enter submits”
 *   D  (20.12.2026) #btn-forgot back to type="button" → red: „Enter sendet ab“ (no default button, so
 *      the implicit submission that pressEnter() plays clicks nothing)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, pressEnter, waitFor } = require('../helpers/ui');

/** @param {string} id
 * @param {import('../helpers/ui').UiDocument} d
 */
const klick = (d, id) => d.getElementById(id).click();
/** @param {import('../helpers/ui').UiDocument} d */
const focused = d => d.activeElement?.id || d.activeElement?.tagName;

test('focus when switching the fields of the login card', async () => {
  const { w, d } = await openUi({}, { loggedIn: false });
  try {
    await waitFor(() => !d.getElementById('panel-login')?.hidden);
    klick(d, 'link-forgot');
    assert.equal(focused(d), 'forgot-email');
    klick(d, 'link-forgot-to-login');
    assert.equal(focused(d), 'lu');
    klick(d, 'link-register');
    assert.equal(focused(d), 'reg-first');
    klick(d, 'link-to-login');
    assert.equal(focused(d), 'lu');
  } finally {
    w.close();
  }
});

test('forgot password: title, explanation and Enter submits', async () => {
  const { w, d, calls } = await openUi(
    { '/v2/auth/forgot-password': { success: true, message: 'Falls die Adresse existiert, kommt ein Link.' } },
    { loggedIn: false },
  );
  try {
    klick(d, 'link-forgot');
    assert.equal(d.querySelector('#panel-forgot h1').textContent.trim(), 'Passwort vergessen', 'Title');
    assert.match(d.title, /^Passwort vergessen – /);
    const field = d.getElementById('forgot-email');
    assert.match(d.getElementById(field.getAttribute('aria-describedby')).textContent, /Link/);
    field.value = 'anna@example.org';
    pressEnter(field);
    assert.ok(
      await waitFor(() => calls.some(a => a.method === 'POST' && a.url.endsWith('/v2/auth/forgot-password'))),
      'Enter sendet ab',
    );
    assert.ok(await waitFor(() => d.getElementById('forgot-success').hidden === false));
  } finally {
    w.close();
  }
});
