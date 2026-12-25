/**
 * Changing the password on the real bundle in jsdom: every field error of the password rule is reported
 * at once, not only the first.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  btn-sav-pw again with return after the error at the first field → red: “change password …”
 *      (repetition without message)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, tick } = require('../helpers/ui');

/** @param {Element | null | undefined} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('change password: length and repetition reported at once', async () => {
  const { w, d, calls } = await openUi({
    '/v2/auth/profile': { success: true, user: { username: 'anna', email: 'anna@example.org', email_verified: true } },
  });
  try {
    await view(w, 'profile');
    d.getElementById('pw-n').value = 'short';
    d.getElementById('pw-r').value = 'anders';
    d.getElementById('btn-sav-pw').click();
    await tick(30);
    assert.match(text(d.getElementById('pw-n-error')), /mindestens \d+ Zeichen/);
    assert.equal(text(d.getElementById('pw-r-error')), 'Passwörter stimmen nicht überein');
    assert.equal(d.activeElement?.id, 'pw-n');
    assert.equal(
      d.getElementById('confirm-modal').classList.contains('open'),
      false,
      'confirmation prompt despite an error',
    );
    assert.equal(calls.filter(a => a.url.endsWith('/v2/auth/change-password')).length, 0);

    // Only the repetition wrong: only there a message, the old one at the first field is gone.
    d.getElementById('pw-n').value = 'lang-genug-Passwort-1';
    d.getElementById('btn-sav-pw').click();
    await tick(30);
    assert.equal(text(d.getElementById('pw-n-error')), '');
    assert.equal(text(d.getElementById('pw-r-error')), 'Passwörter stimmen nicht überein');
    assert.equal(d.activeElement?.id, 'pw-r');
  } finally {
    w.close();
  }
});
