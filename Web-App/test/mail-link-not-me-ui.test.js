/**
 * The link „Das war ich nicht“ from the mail to the old address opens the mail-link panel,
 * in jsdom; only the button sends the token (a link scanner opening the page does nothing).
 *
 * Counter-checks (measured 29.11.2026, bundle rebuilt):
 *   A  '/email-nicht-ich' removed from KIND_OF_PATH → red (no mail-link panel)
 *   B  the button posts to /v2/auth/approve-login for every kind but cancel → red (no
 *      request to /v2/auth/email-not-me)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('./helpers/ui');

test('the page names the change and only the button sends the token', async () => {
  const { d, calls, w } = await openUi(
    { '/v2/auth/email-not-me': { success: true } },
    { loggedIn: false, url: 'http://localhost/email-nicht-ich#token=abc123' },
  );
  try {
    assert.ok(await waitFor(() => d.getElementById('panel-maillink')?.style.display === 'block'), 'no mail-link panel');
    assert.equal(d.getElementById('maillink-title').textContent, 'Das war ich nicht');
    assert.equal(
      calls.some(c => c.url.includes('email-not-me')),
      false,
      'opening the page sends nothing',
    );
    d.getElementById('btn-maillink').click();
    assert.ok(await waitFor(() => !d.getElementById('maillink-ok').hidden), 'no confirmation');
    const sent = calls.filter(c => c.url.endsWith('/v2/auth/email-not-me'));
    assert.deepEqual(
      sent.map(c => JSON.parse(c.body)),
      [{ token: 'abc123' }],
    );
  } finally {
    w.close();
  }
});
