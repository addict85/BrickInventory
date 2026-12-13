/**
 * The log of the import bar: no line without a name.
 *
 * Counter-checks (measured 10.11.2026):
 *   B  'csv.items_progress' in German to “{done} / {total} Sets” → red:
 *      “the progress text …”
 * That no line arises past logRow is checked by the result in
 * csv-import-result-ui.test.js (“result list with lines”).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

test('the progress text does not talk about sets', () => {
  // The same bar carries sets, parts and minifigures; checked on the loaded dictionaries.
  const { de, en } = require('../helpers/sources').loadTranslations();
  assert.equal(de['csv.sets_progress'] ?? en['csv.sets_progress'], undefined, 'the old key is back');
  for (const [language, text] of [
    ['de', de['csv.items_progress']],
    ['en', en['csv.items_progress']],
  ]) {
    assert.ok(text, `csv.items_progress is missing (${language})`);
    assert.doesNotMatch(text, /sets?\b/i, `${language}: „${text}“ names sets`);
  }
});
