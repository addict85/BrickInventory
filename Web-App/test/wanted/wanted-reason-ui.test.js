/**
 * The wanted-list preview says why an item stays open in the viewer's language: the report rows come
 * from the real reportRow() of the server, pass the contract and are drawn by the real bundle in jsdom.
 *
 * Counter-checks (measured 11.12.2026, each alone):
 *   A  reportRow() sends the former code 'nummer_unbekannt' (contract back to z.string()) → red:
 *      “an open item names its reason in German and English” (de and en: “a raw translation key in
 *      the table”, wanted.reason_nummer_unbekannt)
 *   B  the same code with the contract as z.enum → red: the same test (“Test response violates the contract”)
 *   C  'wanted.reason_color_unknown' deleted from en.js → red: the same test, only (en)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');
const { openUi, waitFor } = require('../helpers/ui');

const { reportRow } = buildAndRequire()('src/wanted/wantedWriter.js');

/** A resolution as wantedResolution.ts delivers it. @param {Record<string, unknown>} over */
const resolution = over => ({
  items: {
    blId: '3001',
    kind: 'part',
    blColor: 85,
    quantity: 2,
    condition: /** @type {null} */ (null),
    maxPrice: /** @type {null} */ (null),
  },
  rbId: /** @type {null} */ (null),
  rbColor: /** @type {null} */ (null),
  rbColorName: /** @type {null} */ (null),
  rbColorHex: /** @type {null} */ (null),
  confidence: /** @type {null} */ (null),
  colorPending: false,
  ...over,
});

const report = () => ({
  success: true,
  preview: true,
  parsed: 2,
  created: 0,
  topped_up: 0,
  failed: 0,
  items: [reportRow(resolution({})), reportRow(resolution({ rbId: '3001', confidence: 'mapped', colorPending: true }))],
  open: [{ kind: 'part', bl_id: '3001', bl_color: 85 }],
});

for (const [language, numberText, colorText] of [
  ['de', 'keine Rebrickable-Nummer bekannt', 'BrickLink-Farbe 85'],
  ['en', 'No Rebrickable number is known', 'BrickLink colour 85'],
]) {
  test(`an open item names its reason in German and English (${language})`, async () => {
    const { w, d } = await openUi({ '/v2/wanted-list/import/xml': report() }, { language });
    try {
      const field = d.getElementById('wanted-xml-part');
      Object.defineProperty(field, 'files', { configurable: true, value: [new w.File(['<INVENTORY/>'], 'l.xml')] });
      field.dispatchEvent(new w.Event('change', { bubbles: true }));
      const table = () => d.getElementById('wanted-xml-table')?.textContent ?? '';
      assert.ok(await waitFor(() => table().includes('3001')), 'the preview table does not come');
      assert.doesNotMatch(table(), /wanted\.reason_/, 'a raw translation key in the table');
      assert.ok(table().includes(numberText), `reason for the unknown number missing: ${table()}`);
      assert.ok(table().includes(colorText), `reason for the unknown color missing: ${table()}`);
    } finally {
      w.close();
    }
  });
}
