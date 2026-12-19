/**
 * A rejected input stands at its field (fieldError): the field is aria-invalid and names the
 * message via aria-describedby, instead of a toast at the screen edge. Real bundle in jsdom.
 *
 * Counter-checks (measured 08.12.2026, each alone, bundle rebuilt):
 *   A  in user-management.js `ruleError('rpw-v', rule)` again `toast(rule, 'error')` → red:
 *      “reset password: rule at the field”
 *   B  `aria-describedby="rpw-v-rule"` removed from #rpw-v → red: “reset password: rule at the field”
 *   C  in household.js `invite_code_expired` removed from INVITE_FIELDS → red: “household: refused code at the field”
 *   D  in settings.js the empty-name check again as toast → red: “profile: empty name at the field”
 *   E  in navigation.js the empty-query fieldError replaced by a toast text → red: “price comparison: empty query at the field”
 *   F  in monitor.js saveJobTime again `toast(…)` instead of fieldError → red: “job time: invalid time at the field”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick, view, switchTab } = require('../helpers/ui');

/** The field is marked and points at its message, which says something.
 * @param {string} id
 * @param {import('../helpers/ui').UiDocument} d
 */
function atField(d, id) {
  const f = d.getElementById(id);
  const msg = d.getElementById(`${id}-error`);
  assert.equal(f.getAttribute('aria-invalid'), 'true', `${id} not aria-invalid`);
  assert.ok((f.getAttribute('aria-describedby') || '').split(/\s+/).includes(`${id}-error`), `${id} not described`);
  assert.ok(msg && !msg.hidden && msg.textContent.trim(), `${id} without visible message`);
  assert.equal(d.querySelector('#toasts .toast.error'), null, 'error also as toast');
}

test('reset password: rule at the field', async () => {
  const o = await openUi({
    '/v2/auth/users': {
      success: true,
      users: [
        { id: 1, username: 'anna', is_admin: true, is_active: true, created_at: '2026-10-01T00:00:00Z' },
        { id: 2, username: 'ben', is_admin: false, is_active: true, created_at: '2026-10-02T00:00:00Z' },
      ],
    },
    '/v2/auth/users/2/password': { $status: 400, success: false, code: 'password_too_common', error: 'Zu häufig' },
  });
  try {
    await switchTab(o.w, 'settings');
    assert.ok(await waitFor(() => o.d.querySelector('#users-tbl [data-click="openRpw"]')), 'no user list');
    o.d.querySelector('#users-tbl [data-click="openRpw"]').click();
    await tick(30);
    const f = o.d.getElementById('rpw-v');
    assert.equal(f.getAttribute('autocomplete'), 'new-password');
    assert.ok(f.getAttribute('aria-describedby').includes('rpw-v-rule'), 'rule not linked');
    f.value = 'kurz';
    o.d.getElementById('btn-rpw').click();
    await tick(30);
    atField(o.d, 'rpw-v');
    assert.equal(o.calls.filter(c => c.method === 'PUT').length, 0, 'too short sent anyway');
    // The rule text stays linked next to the message.
    assert.ok(f.getAttribute('aria-describedby').includes('rpw-v-rule'));

    f.value = 'passwort-passwort';
    f.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    o.d.getElementById('btn-rpw').click();
    await waitFor(() => o.d.getElementById('rpw-v-error')?.textContent === 'Zu häufig');
    atField(o.d, 'rpw-v');
  } finally {
    o.w.close();
  }
});

test('household: refused code at the field', async () => {
  const o = await openUi({
    '/v2/settings/household': { success: true },
    '/v2/settings/household/redeem/check': {
      $status: 409,
      success: false,
      code: 'invite_code_expired',
      error: 'Abgelaufen',
    },
  });
  try {
    await view(o.w, 'household');
    o.d.querySelector('[data-click="redeemHouseholdInvite"]').click();
    await tick(30);
    atField(o.d, 'household-redeem-code');
    const f = o.d.getElementById('household-redeem-code');
    f.value = 'ABCD-EFGH-IJKL-MNOP';
    f.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    o.d.querySelector('[data-click="redeemHouseholdInvite"]').click();
    await waitFor(() => o.d.getElementById('household-redeem-code-error')?.textContent === 'Abgelaufen');
    atField(o.d, 'household-redeem-code');
  } finally {
    o.w.close();
  }
});

test('profile: empty name at the field', async () => {
  const o = await openUi();
  try {
    await view(o.w, 'profile');
    o.d.getElementById('prof-user').value = '';
    o.d.getElementById('btn-sav-prof').click();
    await tick(30);
    atField(o.d, 'prof-user');
  } finally {
    o.w.close();
  }
});

test('price comparison: empty query at the field', async () => {
  const o = await openUi();
  try {
    await view(o.w, 'comparison');
    o.d.querySelector('[data-click="openComparison"]').click();
    await tick(30);
    atField(o.d, 'comparison-query');
  } finally {
    o.w.close();
  }
});

test('job time: invalid time at the field', async () => {
  const o = await openUi({
    '/v2/admin/jobs': {
      success: true,
      jobs: { priceJob: { status: 'idle', progress: 0, total: 0 } },
      schedules: { priceJob: { type: 'daily', time: '03:00' } },
      db: { csv_cache: {}, bl_mapping: {} },
    },
  });
  try {
    await switchTab(o.w, 'settings');
    assert.ok(await waitFor(() => o.d.getElementById('job-time-priceJob')), 'no time field');
    const f = o.d.getElementById('job-time-priceJob');
    f.value = '25:99';
    f.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    await tick(30);
    atField(o.d, 'job-time-priceJob');
    assert.equal(o.calls.filter(c => c.method !== 'GET').length, 0, 'invalid time saved');
  } finally {
    o.w.close();
  }
});
