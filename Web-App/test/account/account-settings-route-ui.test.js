/**
 * The web app reads and writes the account's own settings over the routes the Android app uses:
 * GET /settings for the effective default condition, PUT /settings for language, currency and the
 * voucher switch (shared/api-usage.json); POST /settings stays for the server's values.
 *
 * Counter-checks (measured 15.12.2026, each alone, bundle rebuilt):
 *   A  initDefaultCondition() (js/components/account.js) back on GET /settings/user/default-condition
 *      → red: “the capture forms start with the effective default condition …”
 *   B  the languageChanged handler (js/components/account.js) back on POST /settings → red:
 *      “a language switch saves over PUT /settings”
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

test('the capture forms start with the effective default condition from GET /settings', async () => {
  const { w, d, calls } = await openUi({ '/v2/settings': SETTINGS });
  try {
    assert.ok(
      await waitFor(() => d.getElementById('add-condition')?.value === 'U'),
      'the capture forms start with the effective default condition of the account',
    );
    assert.ok(calls.some(c => c.method === 'GET' && c.url.endsWith('/api/v2/settings')));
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
