/**
 * The web app reads and writes the account's own settings over the routes the Android app uses:
 * PUT /settings for language, currency and the voucher switch (shared/api-usage.json); POST /settings stays
 * for the server's values. The effective default condition comes with the settings the start loads anyway.
 *
 * Counter-checks (measured 15.12.2026, each alone, bundle rebuilt):
 *   B  the languageChanged handler (js/components/account.js) back on POST /settings → red:
 *      “a language switch saves over PUT /settings”
 * Counter-checks (26.12.2026, each alone):
 *   C  loadHouseholdMembers() asks for the preselected place on its own again → red: “the start asks every address
 *      once …” (/storage/locations twice)
 *   D  effective_condition of /settings/raw not used in app-shell.js → red: the same test
 *   E  app-shell.js takes only de and en from the account → red: “the account's language wins, French too”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const SETTINGS = {
  success: true,
  settings: {
    currency: 'CHF',
    price_condition: 'N',
    price_cache_ttl: '24',
    default_price_condition: 'N',
    user_default_condition: 'U',
    effective_condition: 'U',
    app_theme: 'standard',
    remove_empty_vouchers: false,
  },
};

test('the start asks every address once and takes the default condition along', async () => {
  const { w, d, calls } = await openUi({
    '/v2/settings/raw': { success: true, settings: { currency: 'CHF', language: 'de' }, effective_condition: 'U' },
    '/v2/sets/household-members': {
      success: true,
      members: [
        { id: 1, username: 'eltern', is_self: true },
        { id: 2, username: 'kind', is_self: false },
      ],
    },
    '/v2/storage/locations': { success: true, locations: [{ id: 3, name: 'Regal' }], preset: { id: 3, name: 'Regal' } },
  });
  try {
    assert.ok(
      await waitFor(() => d.getElementById('add-condition')?.value === 'U'),
      'the capture forms start with the effective default condition of the account',
    );
    assert.ok(
      await waitFor(() => /** @type {HTMLInputElement | null} */ (d.getElementById('add-storage'))?.value === 'Regal'),
      'the preselected place comes with the list of places',
    );
    const paths = calls.filter(c => c.method === 'GET').map(c => new URL(c.url, 'http://x').pathname);
    const twice = paths.filter((p, n) => paths.indexOf(p) !== n);
    assert.deepEqual(twice, [], 'asked twice at the start');
    assert.ok(!paths.includes('/api/v2/settings'), 'the settings are asked over two routes');
  } finally {
    w.close();
  }
});

test("the account's language wins, French too", async () => {
  const { w } = await openUi({
    '/v2/settings/raw': { success: true, settings: { currency: 'CHF', language: 'fr' }, effective_condition: 'U' },
  });
  try {
    assert.ok(await waitFor(() => w.localStorage.getItem('bim_lang') === 'fr'), 'the browser keeps the language');
  } finally {
    w.close();
  }
});

test('a language switch saves over PUT /settings', async () => {
  const { w, d, calls } = await openUi({
    '/v2/settings': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ o) =>
      o.method === 'PUT' ? { success: true, updated: 1 } : SETTINGS,
  });
  try {
    const select = /** @type {HTMLSelectElement} */ (d.getElementById('lang-select'));
    select.value = 'en';
    select.dispatchEvent(new w.Event('change', { bubbles: true }));
    const saved = () => calls.find(c => c.method === 'PUT' && c.url.endsWith('/api/v2/settings'));
    assert.ok(await waitFor(() => !!saved()), 'a language switch saves over PUT /settings');
    assert.deepEqual(JSON.parse(saved()?.body), { language: 'en' });
    assert.equal(
      calls.some(c => c.method === 'POST' && c.url.endsWith('/api/v2/settings')),
      false,
      'the account value does not go over the server settings',
    );
  } finally {
    w.close();
  }
});
