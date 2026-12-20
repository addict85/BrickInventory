/**
 * The first steps on an empty collection (the same three as in the app): the Rebrickable key only for an
 * administrator, the first set, the Android app; done steps show a check mark, the card goes with the first set.
 *
 * Counter-checks:
 *   A  showFirstSteps() without the admin condition → red “a standard account sees no key step”
 *   B  `paired` always false → red “a paired device marks its step done”
 *   C  galleryEmpty() without firstStepsSlot() → red “an administrator without key …” (no card at all)
 *   D  the first-set step back to the hint text without a button → red “an administrator without key …”
 *   E  `pairable` always true → red “without APP_BASE_URL the pairing step …” (the dead-end button is back)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const TOKEN = {
  token_id: 't1',
  label: 'Pixel',
  created_at: '2026-12-01T10:00:00Z',
  last_used: '2026-12-02T10:00:00Z',
  expires_at: '2027-03-01T10:00:00Z',
  never_expires: false,
  current: false,
  token_prefix: 'bi_',
  hard_expires_at: '2027-12-01T10:00:00Z',
  scope: 'app',
  ip_range: '192.168.1.0/24',
  rotated_at: '2026-12-01T10:00:00Z',
};
/** @param {boolean} admin @param {unknown[]} tokens @param {string} key @param {boolean} [pairable] */
const fixtures = (admin, tokens, key, pairable = true) => ({
  '/v2/auth/me': {
    success: true,
    loggedIn: true,
    user: { id: 1, username: 'anna', is_admin: admin, secondFactorRequired: false },
  },
  '/v2/settings/raw': { success: true, settings: { currency: 'EUR', language: 'de', rebrickable_api_key: key } },
  '/v2/settings/tokens': { success: true, tokens },
  '/v2/settings/tls': { success: true, https: true, pairing_available: pairable, fp: /** @type {null} */ (null) },
});
/** @param {Document} d */
const rows = d =>
  [...d.querySelectorAll('#first-steps .first-step')].map(li => ({
    done: li.classList.contains('first-step-done'),
    action: li.querySelector('button')?.dataset.click ?? null,
  }));

test('an administrator without key and device sees three open steps with their ways there', async () => {
  const { w, d } = await openUi(fixtures(true, [], ''));
  try {
    assert.ok(await waitFor(() => !d.getElementById('first-steps')?.hidden));
    assert.deepEqual(rows(d), [
      { done: false, action: 'openRbHint' },
      { done: false, action: 'openCapture' },
      { done: false, action: 'openView' },
    ]);
  } finally {
    w.close();
  }
});

test('a standard account sees no key step; a paired device marks its step done', async () => {
  const { w, d } = await openUi(fixtures(false, [TOKEN], ''));
  try {
    assert.ok(await waitFor(() => !d.getElementById('first-steps')?.hidden));
    assert.deepEqual(rows(d), [
      { done: false, action: 'openCapture' },
      { done: true, action: null },
    ]);
  } finally {
    w.close();
  }
});

test('without APP_BASE_URL the pairing step says why instead of leading to the QR page', async () => {
  const { w, d } = await openUi(fixtures(true, [], 'key', false));
  try {
    assert.ok(await waitFor(() => !d.getElementById('first-steps')?.hidden));
    assert.deepEqual(rows(d), [
      { done: true, action: null },
      { done: false, action: 'openCapture' },
      { done: false, action: null },
    ]);
    const pair = d.querySelectorAll('#first-steps .first-step')[2];
    assert.match(pair.textContent ?? '', /kennt seine eigene Adresse nicht/);
    assert.match(pair.textContent ?? '', /APP_BASE_URL/, 'the administrator sees the variable to set');
  } finally {
    w.close();
  }
});

test('with a set the card is gone', async () => {
  const { w, d } = await openUi({
    ...fixtures(true, [], ''),
    '/v2/sets': {
      success: true,
      sets: [{ set_number: '21318-1', name: 'Tree House', quantity: 1 }],
      total: 1,
      themes: [],
    },
  });
  try {
    assert.ok(await waitFor(() => d.querySelector('#gallery [data-click="openModal"]')));
    assert.equal(d.getElementById('first-steps'), null);
  } finally {
    w.close();
  }
});
