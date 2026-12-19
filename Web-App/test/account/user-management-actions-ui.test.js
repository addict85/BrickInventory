/**
 * Account management's remaining actions (views/admin/user-management.js) on the real bundle in
 * jsdom: the log with its gaps, an account waiting for approval, a second factor, an announced
 * password, the create form's rules and refusal, the password dialog, (de)activating, unlocking,
 * deleting and withdrawing, each refused once.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   B  the unlock button left out of userActions() → red: “an account waiting for approval is unlocked”
 *   C  in the create handler the name rule removed → red: “the create form names both rules …”
 *
 * Counter-checks (19.12.2026, intended):
 *   A  in loadLog() `e.admin_name || '—'` → `e.admin_name` → red: “the log names unknown actions …”
 *   D  the create handler without showError → red: same test
 *   E  the password handler puts every refusal at the field → red: “the password dialog …”
 *   F  toggleActive() sends after a cancel → red: “(de)activating asks …”
 *   G  withdrawAnnounced() always says withdrawn → red: “withdrawing …”
 *   H  delUser() without showError → red: “withdrawing says whether there was an own announcement …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

const ANNA = { id: 1, username: 'anna', is_admin: true, is_active: true, created_at: '2026-10-01T00:00:00Z' };
const DORA = {
  id: 4,
  username: 'dora',
  is_admin: false,
  is_active: false,
  second_factor: true,
  awaiting_confirmation: true,
  created_at: '2026-10-04T00:00:00Z',
  announced: [{ type: 'password', effective_at: '2026-12-20T10:00:00Z' }],
};
const NO = { $status: 409, success: false, error: 'Abgelehnt vom Server', code: 'conflict' };
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;
const row = (/** @type {import('../helpers/ui').UiDocument} */ d) =>
  [...d.querySelectorAll('#users-tbl tbody tr')].find(r => r.querySelector('strong')?.textContent === 'dora');

/** @param {Record<string, unknown>} answers */
async function users(answers) {
  const o = await openUi({
    '/v2/auth/users': { success: true, users: [ANNA, DORA] },
    '/v2/admin/audit-log': {
      success: true,
      entries: [
        {
          id: 1,
          occurred_at: '2026-12-01T10:00:00Z',
          action: 'account_created',
          details: 'per CSV',
          target_id: 4,
          target_name: 'dora',
          admin_id: 1,
          admin_name: 'anna',
        },
        {
          id: 2,
          occurred_at: '2026-12-02T10:00:00Z',
          action: 'brand_new_action',
          details: null,
          target_id: 9,
          target_name: null,
          admin_id: null,
          admin_name: null,
        },
      ],
    },
    ...answers,
  });
  await switchTab(o.w, 'settings');
  assert.ok(await waitFor(() => row(o.d)), 'dora listed');
  return o;
}
/** @param {import('../helpers/ui').UiDocument} d @param {boolean} [yes] */
async function answer(d, yes = true) {
  assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
  d.getElementById(yes ? 'cd-confirm' : 'cd-cancel').click();
  await tick(20);
}
const press = (/** @type {import('../helpers/ui').UiDocument} */ d, /** @type {string} */ action) =>
  row(d).querySelector(`[data-click="${action}"]`).click();

test('the log names unknown actions and missing names; the row shows its states', async () => {
  const o = await users({});
  try {
    assert.ok(await waitFor(() => o.d.querySelectorAll('#vw-log tbody tr').length === 2));
    const lines = [...o.d.querySelectorAll('#vw-log tbody tr')].map(r =>
      [...r.cells].map(c => c.textContent.trim()).join(' '),
    );
    assert.match(lines[0], /anna Konto angelegt: per CSV dora$/);
    assert.match(lines[1], /— brand_new_action #9$/);
    const roles = row(o.d).querySelector('.roles-cell').textContent;
    assert.match(roles, /Passwort/, 'the announcement names what is announced');
    assert.ok(row(o.d).querySelector('[data-click="resetSecondFactor"]'), 'a second factor can be reset');
    assert.ok(
      row(o.d).querySelector('[data-click="toggleActive"][data-arg2="0"]'),
      'an inactive account can be activated',
    );
  } finally {
    o.w.close();
  }
});

test('an account waiting for approval is unlocked; a refusal is reported', async () => {
  let refuse = true;
  const o = await users({ '/v2/auth/users/4/approve': () => (refuse ? NO : { success: true }) });
  try {
    press(o.d, 'unlockAccount');
    await answer(o.d);
    assert.ok(await waitFor(() => toasts(o.d).includes('Abgelehnt vom Server')));
    refuse = false;
    press(o.d, 'unlockAccount');
    await answer(o.d, false);
    press(o.d, 'unlockAccount');
    await answer(o.d);
    assert.ok(await waitFor(() => toasts(o.d).includes('«dora» freigeschaltet')));
    assert.equal(o.calls.filter(c => c.url.endsWith('/v2/auth/users/4/approve')).length, 2, 'not after cancel');
  } finally {
    o.w.close();
  }
});

test('the create form names both rules before asking; a refusal is reported', async () => {
  const o = await users({
    '/v2/auth/users': (/** @type {string} */ _u, /** @type {any} */ r) =>
      r.method === 'POST' ? NO : { success: true, users: [ANNA, DORA] },
  });
  try {
    o.d.getElementById('btn-cu').click();
    await tick(20);
    assert.match(o.d.getElementById('nu-n-error').textContent, /Benutzernamen eintragen/);
    assert.match(o.d.getElementById('nu-p-error').textContent, /Passwort eintragen/);
    o.d.getElementById('nu-n').value = 'x!';
    o.d.getElementById('btn-cu').click();
    await tick(20);
    assert.ok(o.d.getElementById('nu-n-error').textContent.trim(), 'the name rule');
    assert.equal(o.calls.filter(c => c.method === 'POST' && c.url.endsWith('/v2/auth/users')).length, 0);
    o.d.getElementById('nu-n').value = 'emil';
    o.d.getElementById('nu-p').value = 'Lang-genug-Passwort-1';
    o.d.getElementById('btn-cu').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Abgelehnt vom Server')));
  } finally {
    o.w.close();
  }
});

test('the password dialog: a rule at the field, another refusal as a message, success closes', async () => {
  let reply = /** @type {object} */ ({ $status: 400, success: false, error: 'Zu häufig', code: 'password_too_common' });
  const o = await users({ '/v2/auth/users/4/password': () => reply });
  try {
    press(o.d, 'openRpw');
    assert.ok(o.d.getElementById('pw-modal').classList.contains('open'));
    assert.match(o.d.getElementById('pw-tit').textContent, /dora/);
    o.d.getElementById('rpw-v').value = 'Lang-genug-Passwort-1';
    o.d.getElementById('btn-rpw').click();
    assert.ok(await waitFor(() => o.d.getElementById('rpw-v-error').textContent.includes('Zu häufig')));
    reply = NO;
    o.d.getElementById('btn-rpw').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Abgelehnt vom Server')));
    reply = { success: true };
    o.d.getElementById('btn-rpw').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Passwort zurückgesetzt')));
    assert.equal(o.d.getElementById('pw-modal').classList.contains('open'), false);
  } finally {
    o.w.close();
  }
});

test('(de)activating asks; cancel sends nothing, a refusal is reported, success reloads', async () => {
  let refuse = true;
  const o = await users({ '/v2/auth/users/4/active': () => (refuse ? NO : { success: true }) });
  try {
    press(o.d, 'toggleActive');
    await answer(o.d, false);
    assert.equal(o.calls.filter(c => c.url.endsWith('/users/4/active')).length, 0);
    press(o.d, 'toggleActive');
    await answer(o.d);
    assert.ok(await waitFor(() => toasts(o.d).includes('Abgelehnt vom Server')));
    refuse = false;
    press(o.d, 'toggleActive');
    await answer(o.d);
    assert.ok(await waitFor(() => toasts(o.d).includes('Konto aktiviert')));
    assert.deepEqual(JSON.parse(o.calls.filter(c => c.url.endsWith('/users/4/active')).at(-1)?.body), {
      is_active: true,
    });
  } finally {
    o.w.close();
  }
});

test('withdrawing says whether there was an own announcement; refusals are reported', async () => {
  let reply = /** @type {object} */ (NO);
  const o = await users({
    '/v2/auth/users/4/announced': () => reply,
    '/v2/auth/users/4': { ...NO, error: 'Löschen verweigert' },
    '/v2/auth/users/4/admin': NO,
  });
  try {
    press(o.d, 'withdrawAnnounced');
    assert.ok(await waitFor(() => toasts(o.d).includes('Abgelehnt vom Server')));
    reply = { success: true, withdrawn: 0 };
    press(o.d, 'withdrawAnnounced');
    assert.ok(await waitFor(() => toasts(o.d).includes('Keine eigene Ankündigung')));
    reply = { success: true, withdrawn: 1 };
    press(o.d, 'withdrawAnnounced');
    assert.ok(await waitFor(() => toasts(o.d).includes('zurückgezogen')));
    press(o.d, 'toggleAdmin');
    await answer(o.d, false);
    assert.equal(o.calls.filter(c => c.url.endsWith('/users/4/admin')).length, 0);
    press(o.d, 'delUser');
    await answer(o.d, false);
    press(o.d, 'delUser');
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    const typed = o.d.querySelector('#confirm-modal input');
    if (typed) {
      typed.value = 'dora';
      typed.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    }
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => o.calls.some(c => c.method === 'DELETE' && c.url.endsWith('/v2/auth/users/4'))));
    assert.ok(await waitFor(() => toasts(o.d).includes('Löschen verweigert')), toasts(o.d));
  } finally {
    o.w.close();
  }
});
