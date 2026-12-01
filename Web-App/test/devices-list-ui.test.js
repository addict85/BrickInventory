/**
 * “Angemeldete Geräte” lists browsers and apps together: this device first and marked, without a
 * button; another browser is signed out after one question with its own request. With only this
 * browser signed in the list says so. Real bundle in jsdom.
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  loadTokens() back to the app tokens only → red: “browsers and apps in one list …”
 *   B  revokeSession() sends DELETE to /settings/tokens/ → red: “another browser is signed out …”
 *   C  the “only this device” note removed → red: “only this browser: the list says so”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, view } = require('./helpers/ui');

const NOW = '2026-12-01T10:00:00.000Z';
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
  expires_at: null,
  never_expires: true,
  current: false,
  token_prefix: 'aaaaaaaa',
  hard_expires_at: null,
  scope: 'app',
  ip_range: null,
  rotated_at: NOW,
};

const rows = d => [...d.querySelectorAll('#tokens-tbl tbody tr')];

test('browsers and apps in one list, another browser is signed out', async () => {
  const deleted = [];
  const { w, d } = await openUi({
    '/v2/settings/tokens': { success: true, tokens: [TOKEN] },
    '/v2/settings/sessions': {
      success: true,
      sessions: [browser('b', 'Safari · iPhone', false), browser('c', 'Firefox · Windows', true)],
    },
    [`/v2/settings/sessions/${'b'.repeat(32)}`]: (_url, o) => {
      deleted.push(o?.method);
      return { success: true, deleted: 1 };
    },
  });
  try {
    await view(w, 'app');
    assert.ok(await waitFor(() => rows(d).length === 3), 'browsers and apps in one list …');
    const text = rows(d).map(r => r.cells[0].textContent.replace(/\s+/g, ' ').trim());
    assert.deepEqual(text, ['Firefox · Windows Browser Dieses Gerät', 'Safari · iPhone Browser', 'Pixel 8 App']);
    assert.equal(rows(d)[0].querySelector('button'), null, 'no button for this device');
    rows(d)[1].querySelector('[data-click="revokeSession"]').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').style.display === 'flex'));
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => deleted.length === 1), 'another browser is signed out after one question');
    assert.deepEqual(deleted, ['DELETE']);
  } finally {
    w.close();
  }
});

test('only this browser: the list says so', async () => {
  const { w, d } = await openUi({
    '/v2/settings/tokens': { success: true, tokens: [] },
    '/v2/settings/sessions': { success: true, sessions: [browser('c', null, true)] },
  });
  try {
    await view(w, 'app');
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
