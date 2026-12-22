/**
 * A voucher takes the currency of its issuing country, and a deviation from the account currency is named,
 * on the real bundle in jsdom.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  COUNTRY_CURRENCY['de-CH'] set to EUR → red: “vouchers: currency of the issuing country”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('vouchers: currency of the issuing country, deviation named', async () => {
  const { w, d } = await openUi({
    '/v2/settings/raw': {
      success: true,
      settings: { currency: 'EUR', language: 'de', rebrickable_api_key: 'probe', voucher_country: 'de-CH' },
    },
    '/v2/vouchers': {
      success: true,
      vouchers: [{ id: 3, number: '6123456789012', pin: '', amount: 50, currency: 'EUR', has_pdf: false }],
    },
  });
  try {
    await view(w, 'vouchers');
    await waitFor(() => d.querySelector('.voucher-row'));
    assert.equal(d.getElementById('v-currency').value, 'CHF');
    assert.match(text(d.querySelector('.voucher-deviation')), /Andere Währung als das Ausgabeland \(CHF\)/);
    assert.match(text(d.getElementById('voucher-country-currency')), /CHF/);
  } finally {
    w.close();
  }
});
