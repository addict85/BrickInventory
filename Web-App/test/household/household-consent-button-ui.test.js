/**
 * The household consent names its action on the button, on the real bundle in jsdom.
 *
 * Counter-checks (measured 02.12.2026, each on its own, bundle rebuilt):
 *   A  household.js without `confirm:` in the step-up → red: “household consent: the button
 *      says „Einladung annehmen“” (button text „Bestätigen“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

test('household consent: the button says „Einladung annehmen“', async () => {
  const { w, d } = await openUi({
    '/v2/settings/household/redeem/check': { success: true, inviter: { id: 2, username: 'beat' } },
    '/v2/settings/household/redeem': {
      $status: 400,
      success: false,
      code: 'current_password_required',
      error: 'Bitte bestätigen',
      step_up: 'password',
    },
  });
  try {
    d.querySelector('#tab-more [data-more-id="household"]').click();
    await waitFor(() => !!d.getElementById('household-redeem-code'));
    d.getElementById('household-redeem-code').value = 'ABCD-EFGH-IJKL-MNOP';
    d.querySelector('[data-click="redeemHouseholdInvite"]').click();
    assert.ok(await waitFor(() => d.getElementById('stepup-modal').classList.contains('open')), 'consent dialog');
    assert.equal(d.getElementById('su-confirm').textContent.trim(), 'Einladung annehmen');
    d.getElementById('su-cancel').click();
    // Any other proof keeps the plain word.
    assert.ok(await waitFor(() => !d.getElementById('stepup-modal').classList.contains('open')));
  } finally {
    w.close();
  }
});
