/**
 * The profile's save paths (views/profile/settings.js) in jsdom: the address states (verified, open,
 * pending change), a refused name at its field, a changed address with and without a sent mail, a
 * refused password and a changed one, and the two delete buttons refused once.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   B  the profile handler without responseError() → red: “saving the profile …” (no field error)
 *   C  `d.emailChanged && !d.emailSent` swapped → red: same test
 *
 * Counter-checks (19.12.2026, intended):
 *   A  showEmailState() without the pending hint → red: “the address states …”
 *   D  the password handler without responseError() → red: “a refused password …”
 *   E  the btn-dall handler without showError → red: “deleting everything or the account …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

const USER = (/** @type {object} */ o) => ({
  success: true,
  user: {
    id: 1,
    username: 'anna',
    email: 'anna@example.org',
    first_name: 'Anna',
    last_name: /** @type {null} */ (null),
    email_verified: false,
    new_email: /** @type {null} */ (null),
    ...o,
  },
});
const NO = { $status: 409, success: false, error: 'Abgelehnt', code: 'conflict' };
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

/** @param {Record<string, unknown>} answers */
async function profile(answers) {
  const o = await openUi({ '/v2/auth/profile': USER({}), ...answers });
  o.d.querySelector('#umenu-pop [data-more-id="profile"]').click();
  assert.ok(await waitFor(() => o.d.getElementById('prof-user').value === 'anna'), 'profile loaded');
  return o;
}

test('the address states: open, pending change', async () => {
  const o = await profile({ '/v2/auth/profile': USER({ new_email: 'neu@example.org' }) });
  try {
    assert.match(o.d.getElementById('prof-email-verified').textContent, /nicht verifiziert/);
    assert.match(o.d.getElementById('prof-email-hint').textContent, /neu@example\.org/);
  } finally {
    o.w.close();
  }
});

test('saving the profile: a refused name at its field, a changed address with and without mail', async () => {
  let reply = /** @type {object} */ ({ $status: 400, success: false, error: 'Name vergeben', code: 'username_taken' });
  const o = await profile({
    '/v2/auth/profile': (/** @type {string} */ _u, /** @type {any} */ r) =>
      r.method === 'PUT' ? reply : USER({ email_verified: true }),
  });
  try {
    const save = () => o.d.getElementById('btn-sav-prof').click();
    save();
    assert.ok(await waitFor(() => o.d.getElementById('prof-user').getAttribute('aria-invalid') === 'true'));
    assert.match(o.d.getElementById('prof-user-error').textContent, /Name vergeben/);
    reply = { success: true, emailChanged: true, emailSent: false };
    save();
    assert.ok(await waitFor(() => o.d.querySelector('#toasts .toast.error')), toasts(o.d));
    assert.match(o.d.getElementById('prof-email-verified').textContent, /verifiziert/);
    reply = { success: true, emailChanged: true, emailSent: true };
    save();
    assert.ok(await waitFor(() => /Bestätigung an die neue Adresse/.test(toasts(o.d))), toasts(o.d));
  } finally {
    o.w.close();
  }
});

test('a refused password stays at the field; a changed one clears the fields', async () => {
  let reply = /** @type {object} */ ({ $status: 400, success: false, error: 'Zu häufig', code: 'password_too_common' });
  const o = await profile({ '/v2/auth/change-password': () => reply });
  try {
    const fill = () => {
      o.d.getElementById('pw-n').value = 'Lang-genug-Passwort-1';
      o.d.getElementById('pw-r').value = 'Lang-genug-Passwort-1';
      o.d.getElementById('btn-sav-pw').click();
    };
    fill();
    assert.ok(await waitFor(() => /Zu häufig/.test(o.d.getElementById('pw-n-error').textContent)));
    reply = { success: true };
    fill();
    assert.ok(await waitFor(() => /Passwort geändert/.test(toasts(o.d))));
    assert.equal(o.d.getElementById('pw-n').value, '');
  } finally {
    o.w.close();
  }
});

test('deleting everything or the account: a refusal is shown, a cancel sends nothing', async () => {
  const o = await profile({ '/v2/inventory': NO, '/v2/auth/account': { ...NO, error: 'Konto gesperrt' } });
  try {
    o.d.getElementById('btn-dall').click();
    assert.ok(await waitFor(() => /Abgelehnt/.test(toasts(o.d))), toasts(o.d));
    o.d.getElementById('btn-account-delete').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-cancel').click();
    await tick(30);
    assert.ok(!o.calls.some(c => c.method === 'DELETE' && c.url.endsWith('/v2/auth/account')), 'nothing after cancel');
    o.d.getElementById('btn-account-delete').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => /Konto gesperrt/.test(toasts(o.d))), toasts(o.d));
  } finally {
    o.w.close();
  }
});
