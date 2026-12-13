/**
 * Whoever formats money also says WHICH.
 *
 * Counter-check (measured 08.11.2026): in fmtN `cur||accountCurrency||'EUR'` →
 * `cur||'EUR'` → red: “the fallback of fmtN is the configured currency”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildTestBundle } = require('../helpers/bundle');
process.env.TEST_BUNDLE = buildTestBundle(
  'geldformat',
  "import { fmtN } from './generic/format.js';\nwindow.__fmtN = fmtN;\n",
);
const { openUi, SIGNED_IN, waitFor } = require('../helpers/ui');

/**
 * Second line of defense: should a call without a currency arise after all,
 * it shows the CONFIGURED one — not euros for somebody who calculates in
 * francs. On the bundle in jsdom, with francs in the settings.
 */
test('the fallback of fmtN is the configured currency', async () => {
  const { w } = await openUi({
    '/v2/settings/raw': { success: true, settings: { ...SIGNED_IN['/v2/settings/raw'].settings, currency: 'CHF' } },
  });
  try {
    assert.ok(await waitFor(() => /CHF/.test(w.__fmtN(12.5))), `without currency: ${w.__fmtN(12.5)}`);
    assert.match(w.__fmtN(12.5, 'USD'), /\$|USD/, 'The named currency wins');
  } finally {
    w.close();
  }
});
