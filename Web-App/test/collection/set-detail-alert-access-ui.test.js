/**
 * Without access to the price service no market price arrives, so a price alert could never fire. The set detail then
 * shows a sentence with the way out (administrator: enter the access; everyone else: ask one) instead of
 * the alert fields, and the folded summary says „nicht verfügbar“ with reason and next step. With access the fields stay.
 *
 * Counter-checks:
 *   A  alertWithoutAccess() not called in loadSetFollowups() → red “without access to the price service …” (fields stay)
 *   B  the early return in ownersFields() removed → red at the summary (loadAlert() empties it again)
 *   C  the admin branch for everyone → red “a standard account …” (a button it cannot use)
 *   D  (planned, verify in test phase) the summary back to the bare „nicht verfügbar“ → red: both tests
 *      without access (the summary names neither reason nor next step)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const SET = {
  set_number: '21318-1',
  name: 'Tree House',
  theme: 'Ideas',
  year: 2019,
  quantity: 1,
  conditions: ['N'],
  added_at: '2026-11-01T10:00:00Z',
};

/** @param {boolean | undefined} access @param {boolean} admin */
async function openDetail(access, admin) {
  const o = await openUi({
    '/v2/auth/me': {
      success: true,
      loggedIn: true,
      user: { id: 1, username: 'anna', is_admin: admin, secondFactorRequired: false },
    },
    '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
    '/v2/sets/21318-1': { success: true, set: SET },
    '/v2/sets/21318-1/alert': { success: true, alerts: [] },
    '/v2/sets/21318-1/price-history': {
      success: true,
      set_number: '21318-1',
      currency: 'CHF',
      history_new: [],
      history_used: [],
      by_condition: {},
      chart: { labels: [], values: [] },
      ...(access === undefined ? {} : { bricklink_access: access }),
    },
  });
  await waitFor(() => o.d.querySelector('#gallery [data-click="openModal"]'));
  o.d.querySelector('#gallery [data-click="openModal"]').click();
  await waitFor(() => o.calls.some(c => c.url.includes('/price-history')));
  await o.settle();
  return o;
}

test('without access to the price service the alert shows why instead of its fields', async () => {
  const o = await openDetail(false, true);
  try {
    assert.ok(await waitFor(() => o.d.getElementById('m-alert-no-access')));
    assert.equal(o.d.getElementById('m-alert-val'), null, 'the fields are gone');
    assert.match(o.d.getElementById('m-alert').textContent ?? '', /kann ein Preisalarm nie auslösen/);
    assert.equal(o.d.querySelector('#m-alert [data-click="openPriceServiceSettings"]')?.tagName, 'BUTTON');
    assert.equal(
      o.d.getElementById('m-alert-summary').textContent,
      '· nicht verfügbar — Zugang zum Preisdienst fehlt, aufklappen zum Eintragen',
    );
  } finally {
    o.w.close();
  }
});

test('a standard account is told to ask the administrator', async () => {
  const o = await openDetail(false, false);
  try {
    assert.ok(await waitFor(() => o.d.getElementById('m-alert-no-access')));
    assert.equal(o.d.querySelector('#m-alert [data-click="openPriceServiceSettings"]'), null);
    assert.match(o.d.getElementById('m-alert').textContent ?? '', /Bitte den Administrator fragen/);
    assert.equal(
      o.d.getElementById('m-alert-summary').textContent,
      '· nicht verfügbar — Zugang zum Preisdienst fehlt, Administrator fragen',
    );
  } finally {
    o.w.close();
  }
});

test('with access the alert fields stay', async () => {
  const o = await openDetail(true, true);
  try {
    assert.ok(o.d.getElementById('m-alert-val'));
    assert.equal(o.d.getElementById('m-alert-no-access'), null);
  } finally {
    o.w.close();
  }
});
