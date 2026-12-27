/**
 * “Angemeldete Geräte” lists browsers and apps together: this device first and marked, without a
 * button; another browser is signed out after one question with its own request. With only this
 * browser signed in the list says so. The list lives under Konto & Einstellungen → Geräte; the
 * Android-App page only links there. The „Netz“ column appears only when a row has a network.
 * Real bundle in jsdom.
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  loadTokens() back to the app tokens only → red: “browsers and apps in one list …”
 *   B  revokeSession() sends DELETE to /settings/tokens/ → red: “another browser is signed out …”
 *   C  the “only this device” note removed → red: “only this browser: the list says so”
 *   (measured 02.12.2026, each alone, bundle rebuilt)
 *   D  loadTokens registered on the 'app' view again instead of 'profile' → red: the first three tests
 *      (no rows under Konto & Einstellungen)
 *   E  withNetwork always true → red: “no network anywhere: no „Netz“ column”
 *   F  openDevices() without jumpTo('view', 'profile') → red: “the Android-App page links to the devices”
 *   (measured 12.12.2026, each alone, bundle rebuilt)
 *   G  boundBadge() always the unbound badge → red: “an app access says whether it is bound to its device”
 *   H  boundBadge() left out of tokenRow() → red: the same test and “browsers and apps in one list …”
 *   I  boundBadge() without the look at request_attested → red: “an app access says whether it is bound to its device”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, view } = require('../helpers/ui');

const NOW = '2026-12-01T10:00:00.000Z';
/** @param {string} id @param {string} device @param {boolean} current */
const browser = (id, device, current) => ({
  session_id: id.repeat(32),
  device,
  signed_in_at: NOW,
  last_used: NOW,
  expires_at: '2026-12-02T10:00:00.000Z',
  current,
});
const TOKEN = {
  token_id: 'a'.repeat(16),
  label: 'Pixel 8',
  created_at: NOW,
  last_used: NOW,
  expires_at: /** @type {null} */ (null),
  never_expires: true,
  current: false,
  token_prefix: 'aaaaaaaa',
  hard_expires_at: /** @type {null} */ (null),
  scope: 'app',
  ip_range: /** @type {null} */ (null),
  rotated_at: NOW,
  request_bound: false,
};

const rows = (/** @type {import('../helpers/ui').UiDocument} */ d) => [...d.querySelectorAll('#tokens-tbl tbody tr')];

test('browsers and apps in one list, another browser is signed out', async () => {
  /** @type {(string | undefined)[]} */
  const deleted = [];
  const { w, d } = await openUi({
    '/v2/settings/tokens': { success: true, tokens: [TOKEN] },
    '/v2/settings/sessions': {
      success: true,
      sessions: [browser('b', 'Safari · iPhone', false), browser('c', 'Firefox · Windows', true)],
    },
    [`/v2/settings/sessions/${'b'.repeat(32)}`]: (
      /** @type {string} */ _url,
      /** @type {import('../helpers/ui').UiRequest} */ o,
    ) => {
      deleted.push(o?.method);
      return { success: true, deleted: 1 };
    },
  });
  try {
    await view(w, 'profile');
    assert.ok(await waitFor(() => rows(d).length === 3), 'browsers and apps in one list …');
    const text = rows(d).map(r => r.cells[0].textContent.replace(/\s+/g, ' ').trim());
    assert.deepEqual(text, [
      'Firefox · Windows Browser Dieses Gerät',
      'Safari · iPhone Browser',
      'Pixel 8 App Nicht gerätegebunden',
    ]);
    assert.equal(rows(d)[0].querySelector('.btn.btn-danger'), null, 'no sign-out button for this device');
    rows(d)[1].querySelector('[data-click="revokeSession"]').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')));
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => deleted.length === 1), 'another browser is signed out after one question');
    assert.deepEqual(deleted, ['DELETE']);
    const head = [...d.querySelectorAll('#tokens-tbl thead th')].map(th => th.textContent);
    assert.equal(head.includes('Netz'), false, 'no network anywhere: no „Netz“ column');
    // Column 1 is the phone's summary line, hidden in the wide table.
    assert.equal(head[4], 'Zugriff');
    assert.equal(rows(d)[0].cells[4].textContent, 'alles');
    assert.equal(rows(d)[0].cells.length, head.length);
  } finally {
    w.close();
  }
});

test('an app access says whether it is bound to its device', async () => {
  const { w, d } = await openUi({
    '/v2/settings/tokens': {
      success: true,
      tokens: [
        { ...TOKEN, label: 'Pixel 9', token_id: 'b'.repeat(16), request_bound: true, request_attested: true },
        { ...TOKEN, label: 'Fairphone', token_id: 'd'.repeat(16), request_bound: true, request_attested: false },
        { ...TOKEN, label: 'Pixel 4' },
      ],
    },
    '/v2/settings/sessions': { success: true, sessions: [browser('c', 'Firefox · Windows', true)] },
  });
  try {
    await view(w, 'profile');
    assert.ok(await waitFor(() => rows(d).length === 4));
    const badge = (/** @type {string} */ label) =>
      rows(d)
        .find(r => r.cells[0].textContent.includes(label))
        ?.querySelector('.device-name .rb[title]');
    assert.equal(badge('Pixel 9')?.textContent, 'Gerätegebunden');
    assert.equal(badge('Fairphone')?.textContent, 'Ohne Gerätenachweis');
    assert.equal(badge('Pixel 4')?.textContent, 'Nicht gerätegebunden');
    assert.match(badge('Pixel 4')?.getAttribute('title') ?? '', /neu an/);
    assert.equal(rows(d)[0].querySelector('.rb[title]'), null, 'a browser session carries no such badge');
  } finally {
    w.close();
  }
});

test('only this browser: the list says so', async () => {
  const { w, d } = await openUi({
    '/v2/settings/tokens': { success: true, tokens: [] },
    '/v2/settings/sessions': { success: true, sessions: [browser('c', '', true)] },
  });
  try {
    await view(w, 'profile');
    assert.ok(await waitFor(() => rows(d).length === 1));
    assert.match(rows(d)[0].cells[0].textContent, /Browser/);
    assert.ok(
      await waitFor(() => d.getElementById('tokens-tbl').textContent.includes('Keine weiteren Geräte angemeldet.')),
      'only this browser: the list says so',
    );
  } finally {
    w.close();
  }
});

test('a token bound to a network shows the „Netz“ column in every row', async () => {
  const { w, d } = await openUi({
    '/v2/settings/tokens': { success: true, tokens: [{ ...TOKEN, ip_range: '192.168.1.0/24' }] },
    '/v2/settings/sessions': { success: true, sessions: [browser('c', 'Firefox · Windows', true)] },
  });
  try {
    await view(w, 'profile');
    assert.ok(await waitFor(() => rows(d).length === 2));
    const head = [...d.querySelectorAll('#tokens-tbl thead th')].map(th => th.textContent);
    const network = head.indexOf('Netz');
    assert.ok(network > 0, 'column „Netz“ missing');
    assert.deepEqual(
      rows(d).map(r => r.cells[network].textContent),
      ['—', '192.168.1.0/24'],
    );
  } finally {
    w.close();
  }
});

test('the Android-App page links to the devices', async () => {
  const { w, d } = await openUi(
    {
      '/v2/settings/tokens': { success: true, tokens: [TOKEN] },
      '/v2/settings/sessions': { success: true, sessions: [browser('c', 'Firefox · Windows', true)] },
    },
    // jsdom has no layout and therefore no scrollIntoView.
    { before: w => (w.Element.prototype.scrollIntoView = () => {}) },
  );
  try {
    await view(w, 'app');
    assert.equal(d.querySelector('#tab-app #tokens-tbl'), null, 'the list is still on the Android-App page');
    d.querySelector('#tab-app [data-click="openDevices"]').click();
    assert.ok(await waitFor(() => d.getElementById('tab-profile').classList.contains('active')), 'profile not opened');
    assert.ok(await waitFor(() => rows(d).length === 2), 'devices not loaded');
    assert.equal(d.activeElement?.id, 'account-t-devices');
  } finally {
    w.close();
  }
});
