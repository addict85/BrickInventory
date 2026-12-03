/**
 * The link „Das war ich nicht – Konto sperren“ from the password and second-factor notices
 * opens the mail-link panel, in jsdom; only the button sends the token.
 *
 * Counter-checks (measured 30.11.2026, bundle rebuilt):
 *   A  '/konto-sperren' removed from KIND_OF_PATH → red (no mail-link panel)
 *   B  the lock kind posts to /v2/auth/email-not-me → red (no request to /v2/auth/lock-account)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('./helpers/ui');

test('the lock page says what happens and only the button sends the token', async () => {
  const { d, calls, w } = await openUi(
    { '/v2/auth/lock-account': { success: true } },
    { loggedIn: false, url: 'http://localhost/konto-sperren#token=7.1900000000.abc' },
  );
  try {
    assert.ok(await waitFor(() => d.getElementById('panel-maillink')?.style.display === 'block'), 'no mail-link panel');
    assert.equal(d.getElementById('maillink-title').textContent, 'Das war ich nicht – Konto sperren');
    assert.match(d.getElementById('maillink-text').textContent, /Passwort vergessen/);
    assert.equal(
      calls.some(c => c.url.includes('lock-account')),
      false,
      'opening the page sends nothing',
    );
    d.getElementById('btn-maillink').click();
    assert.ok(await waitFor(() => !d.getElementById('maillink-ok').hidden), 'no confirmation');
    const sent = calls.filter(c => c.url.endsWith('/v2/auth/lock-account'));
    assert.deepEqual(
      sent.map(c => JSON.parse(c.body)),
      [{ token: '7.1900000000.abc' }],
    );
  } finally {
    w.close();
  }
});
