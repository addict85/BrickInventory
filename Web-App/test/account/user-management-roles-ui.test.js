/**
 * Account management: the role stands as a plain chip. „Administratorrechte entziehen“ and
 * „Zum Administrator machen“ sit under „Weitere“ and act after a confirmation; against the own
 * account (and thus the last administrator) there is no button. The table has no ID column.
 * On the real bundle in jsdom.
 *
 * Counter-checks (measured 16.11.2026, each on its own, bundle rebuilt):
 *   A  in rolle() the X also for the own account (`self` ignored) → red:
 *      “own account: chip without X” and “a single administrator: no X”
 *   B  data-arg2 on the X again fixed '0' → red: “„Administratorrechte entziehen“ in the menu revokes after confirmation” (is_admin true instead of false)
 *   C  aria-label on the X again without the account name (users.role.admin) → red:
 *      “default chip without X, „Zum Administrator machen“ in the menu appoints” (name of the button)
 *   D  the appoint button left out in rolle() → red: “default chip without X, „Zum Administrator machen“ in the menu appoints” and “a single administrator: no X”
 *   E  the list no longer output in angekuendigt() → red: “default chip without X, „Zum Administrator machen“ in the menu appoints” (Angekündigt missing after the response)
 *   F  (26.11.2026) toggleAdmin sends `admin_password` again → red: “default chip without X, „Zum Administrator machen“ in the menu appoints” (the body; a login is enough, docs/SECURITY-DESIGN.md)
 *   G  (01.12.2026) the appoint button back next to the chip → red: “default chip without X,
 *      „Zum Administrator machen“ …” (not in the menu)
 * Since 02.12.2026 revoking moved from the chip's X into the menu (UX review 6, W11); A–C and F
 * now refer to that menu entry:
 *   H  the revoke entry labelled 'users.action.make_admin' again → red: “„Administratorrechte
 *      entziehen“ in the menu …” (the wording)
 *   I  the „ID“ heading back in the table → red: “the table shows no internal ID”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

const ANNA = { id: 1, username: 'anna', is_admin: true, is_active: true, created_at: '2026-10-01T00:00:00Z' };
const BEN = { id: 2, username: 'ben', is_admin: false, is_active: true, created_at: '2026-10-02T00:00:00Z' };
const CARLA = { id: 3, username: 'carla', is_admin: true, is_active: true, created_at: '2026-10-03T00:00:00Z' };
const AB = '2026-11-17T10:00:00Z';

/** @param {string} name
 * @param {import('../helpers/ui').UiDocument} d
 */
const row = (d, name) =>
  [...d.querySelectorAll('#users-tbl tbody tr')].find(r => r.querySelector('strong')?.textContent === name);

/** @param {import('../helpers/ui').UiDocument} d */
async function confirm(d) {
  assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'no dialog');
  assert.equal(d.querySelector('#confirm-modal input[type="password"]'), null, 'a password prompt');
  const title = d.getElementById('cd-title').textContent;
  d.getElementById('cd-confirm').click();
  return title;
}

test('„Administratorrechte entziehen“ in the menu revokes after confirmation', async () => {
  let announced = false;
  const { w, d, calls } = await openUi({
    '/v2/auth/users': () => ({
      success: true,
      users: [ANNA, BEN, { ...CARLA, announced: announced ? [{ type: 'revoke_role', effective_at: AB }] : [] }],
    }),
    '/v2/auth/users/3/admin': () => {
      announced = true;
      return { success: true, effective_at: AB };
    },
  });
  try {
    await switchTab(w, 'settings');
    await waitFor(() => row(d, 'carla'));
    assert.equal(row(d, 'carla').querySelector('.roles-cell .rb')?.textContent.trim(), 'Administrator');
    assert.equal(row(d, 'carla').querySelector('.roles-cell button'), null, 'a button on the role chip');
    const x = row(d, 'carla').querySelector('.more-list button[data-click="toggleAdmin"][data-arg2="1"]');
    assert.ok(x, 'revoking in the menu');
    assert.equal(x.textContent.trim(), 'Administratorrechte entziehen');
    assert.equal(x.getAttribute('aria-label'), 'Administratorrechte entziehen: carla');
    assert.equal(x.getAttribute('type'), 'button');
    assert.equal(
      row(d, 'carla').querySelector('[data-click="toggleAdmin"][data-arg2="0"]'),
      null,
      'no promoting on the administrator',
    );

    x.click();
    assert.equal(await confirm(d), '«carla» die Administratorrolle entziehen?');
    assert.ok(await waitFor(() => calls.some(a => a.method === 'PUT' && a.url.includes('/v2/auth/users/3/admin'))));
    const put = calls.find(a => a.method === 'PUT' && a.url.includes('/v2/auth/users/3/admin'));
    assert.ok(put);
    assert.deepEqual(JSON.parse(put.body), { is_admin: false });
    // Against an administrator it only takes effect after 24 h; the list shows it.
    assert.ok(
      await waitFor(() => /Angekündigt: Administratorrechte entziehen ab/.test(row(d, 'carla')?.textContent || '')),
      '„Angekündigt“ is missing after the response',
    );
    assert.match(d.getElementById('toasts').textContent, /Die Änderung gilt ab/);
  } finally {
    w.close();
  }
});

test('default chip without X, „Zum Administrator machen“ in the menu appoints', async () => {
  const { w, d, calls } = await openUi({
    '/v2/auth/users': { success: true, users: [ANNA, BEN, CARLA] },
    '/v2/auth/users/2/admin': { success: true },
  });
  try {
    await switchTab(w, 'settings');
    await waitFor(() => row(d, 'ben'));
    const entry = row(d, 'ben');
    assert.equal(entry.querySelector('.rb.ru')?.textContent.trim(), 'Standard');
    assert.equal(entry.querySelector('.roles-cell button'), null, 'a button next to the role chip');
    const k = entry.querySelector('.more-list button[data-click="toggleAdmin"][data-arg2="0"]');
    assert.ok(k, 'promoting in the menu');
    assert.equal(k.textContent.trim(), 'Zum Administrator machen');
    assert.equal(k.querySelector('use')?.getAttribute('href'), '#i-plus');
    assert.equal(k.getAttribute('aria-label'), 'Zum Administrator machen: ben');

    k.click();
    assert.equal(await confirm(d), '«ben» zum Administrator machen?');
    assert.ok(await waitFor(() => calls.some(a => a.method === 'PUT' && a.url.includes('/v2/auth/users/2/admin'))));
    const put = calls.find(a => a.method === 'PUT' && a.url.includes('/v2/auth/users/2/admin'));
    assert.ok(put);
    assert.deepEqual(JSON.parse(put.body), { is_admin: true });
    assert.ok(await waitFor(() => /Rolle geändert/.test(d.getElementById('toasts').textContent)));
  } finally {
    w.close();
  }
});

test('own account: no action', async () => {
  const { w, d } = await openUi({ '/v2/auth/users': { success: true, users: [ANNA, BEN, CARLA] } });
  try {
    await switchTab(w, 'settings');
    await waitFor(() => row(d, 'anna'));
    const entry = row(d, 'anna');
    assert.equal(entry.querySelector('.roles-cell .rb')?.textContent.trim(), 'Administrator');
    assert.equal(entry.querySelectorAll('button').length, 0, 'no button against the own account');
    assert.ok(
      row(d, 'carla').querySelector('[data-click="toggleAdmin"][data-arg2="1"]'),
      'test data: a foreign administrator can be revoked',
    );
  } finally {
    w.close();
  }
});

test('a single administrator: nothing revokes', async () => {
  const { w, d } = await openUi({ '/v2/auth/users': { success: true, users: [ANNA, BEN] } });
  try {
    await switchTab(w, 'settings');
    await waitFor(() => row(d, 'ben'));
    assert.equal(
      [...d.querySelectorAll('#users-tbl .roles-cell .rb')].filter(c => c.textContent.trim() === 'Administrator')
        .length,
      1,
      'test data: one administrator',
    );
    assert.equal(
      d.querySelectorAll('#users-tbl [data-click="toggleAdmin"][data-arg2="1"]').length,
      0,
      'nothing revokes the last administrator',
    );
    assert.ok(row(d, 'ben').querySelector('[data-click="toggleAdmin"][data-arg2="0"]'), 'promoting stays possible');
  } finally {
    w.close();
  }
});

test('the table shows no internal ID', async () => {
  const { w, d } = await openUi({ '/v2/auth/users': { success: true, users: [ANNA, BEN, CARLA] } });
  try {
    await switchTab(w, 'settings');
    await waitFor(() => row(d, 'ben'));
    const heads = [...d.querySelectorAll('#users-tbl thead th')].map(h => h.textContent.trim());
    assert.deepEqual(heads, ['Benutzername', 'Rolle', 'Erstellt', 'Aktionen']);
    assert.ok(![...row(d, 'ben').querySelectorAll('td')].some(c => c.textContent.trim() === '2'), 'the ID in a cell');
  } finally {
    w.close();
  }
});
