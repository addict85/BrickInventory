/**
 * In the account the currency applies immediately after a prompt about the market prices, while the
 * password has its own button, on the real bundle in jsdom.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  data-change="saveCurrency" removed on the currency field → red:
 *      “account: currency applies immediately”
 *   B  (05.11.2026) prompt before the currency change removed from saveCurrency → red: “account: currency
 *      applies immediately” (no dialog with „Marktpreise“)
 *   C  (15.12.2026) saveCurrency back on POST /settings instead of the account route PUT /settings
 *      → red: “account: currency applies immediately”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor } = require('../helpers/ui');

test('account: currency applies immediately, password has its own button', async () => {
  const { w, d, calls } = await openUi({
    '/v2/auth/profile': { success: true, user: { username: 'anna', email: 'anna@example.org', email_verified: true } },
  });
  try {
    await view(w, 'profile');
    const field = d.getElementById('s-cur');
    field.value = 'CHF';
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    // Before the change a prompt says that the market prices are reloaded.
    assert.ok(
      await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')),
      'confirmation prompt before the currency change',
    );
    assert.match(d.getElementById('cd-msg').textContent, /Marktpreise/);
    d.getElementById('cd-confirm').click();
    await waitFor(() => calls.some(a => a.method === 'PUT' && a.url.endsWith('/v2/settings') && /CHF/.test(a.body)));
    await waitFor(() => !d.getElementById('confirm-modal').classList.contains('open'));
    assert.ok(
      calls.some(a => a.method === 'PUT' && a.url.endsWith('/v2/settings') && JSON.parse(a.body).currency === 'CHF'),
    );
    d.getElementById('pw-n').value = d.getElementById('pw-r').value = 'neu-Passwort-1';
    d.getElementById('btn-sav-pw').click();
    assert.ok(await waitFor(() => calls.some(a => a.url.endsWith('/v2/auth/change-password'))), 'no password request');
    assert.equal(
      calls.some(a => a.url.endsWith('/v2/auth/profile') && a.method === 'PUT'),
      false,
      'password saves the profile along with it',
    );
  } finally {
    w.close();
  }
});
