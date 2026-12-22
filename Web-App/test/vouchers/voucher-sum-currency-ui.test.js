/**
 * The voucher sum stands per currency, real bundle in jsdom.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in loadVouchers again one sum over all currencies → red:
 *      “voucher sum per currency”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, view } = require('../helpers/ui');

test('voucher sum per currency', async () => {
  const o = await openUi(
    {
      '/v2/vouchers': {
        success: true,
        vouchers: [
          { id: 1, number: '1111222233334444', amount: 50, currency: 'EUR' },
          { id: 2, number: '5555666677778888', amount: 20, currency: 'EUR' },
          { id: 3, number: '9999000011112222', amount: 30, currency: 'CHF' },
        ],
      },
    },
    { browserLanguage: 'de-DE' },
  );
  try {
    await view(o.w, 'vouchers');
    await waitFor(() => o.d.getElementById('vouchers-total')?.textContent.trim());
    const sum = o.d.getElementById('vouchers-total').textContent.replace(/\s+/g, ' ');
    assert.match(sum, /70,00 € · .*30,00/);
    assert.match(sum, /CHF/);
  } finally {
    o.w.close();
  }
});
