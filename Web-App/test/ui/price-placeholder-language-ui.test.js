/**
 * The price placeholders follow the number format of each language, on the real bundle in jsdom.
 *
 * Counter-checks (measured on 30.10.2026, each made exactly its own case red):
 *   A  de 'gallery.add.price_ph' back to “79.99” → red: “placeholders per language”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi } = require('../helpers/ui');

test('placeholders per language', async () => {
  for (const [language, expected] of [
    ['de', 'z. B. 79,99'],
    ['en', 'e.g. 79.99'],
  ]) {
    const { w, d } = await openUi({}, { language });
    try {
      assert.equal(d.getElementById('add-price').placeholder, expected);
    } finally {
      w.close();
    }
  }
});
