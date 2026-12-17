/**
 * scripts/checks/check-test-strictness.js holds the exception list to what tsc measures: an error outside
 * the list, a listed file that passes and a listed file newer than the list are each reported.
 *
 * Counter-checks (17.12.2026, each alone):
 *   A  the loop over unlisted failing files removed → red: “an error in a file not on the list is reported”
 *   B  the `added.has(file)` branch removed → red: “a listed file that passes or is newer than the list is reported”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { problems } = require('../../scripts/checks/check-test-strictness.js');

const LIST = {
  since: '2026-12-18',
  strictNullChecks: ['test/old.test.js', 'test/fixed.test.js'],
  noImplicitAny: /** @type {string[]} */ ([]),
};
/** @param {Record<string, string[]>} errors */
const measured = errors => ({
  strictNullChecks: new Map(Object.entries(errors)),
  noImplicitAny: new Map(),
});

test('an error in a file not on the list is reported', () => {
  const found = problems(
    LIST,
    measured({ 'test/old.test.js': ['e'], 'test/fixed.test.js': ['e'], 'test/new.test.js': ['x'] }),
    new Set(),
  );
  assert.equal(found.length, 1);
  assert.match(found[0] ?? '', /^test\/new\.test\.js fails --strictNullChecks \(1\)/);
});

test('a listed file that passes or is newer than the list is reported', () => {
  assert.deepEqual(problems(LIST, measured({ 'test/old.test.js': ['e'] }), new Set(['test/old.test.js'])), [
    'test/old.test.js is newer than the list (2026-12-18); it may not be an exception',
    'test/fixed.test.js passes --strictNullChecks: remove it from test/strictness-exceptions.json',
  ]);
});
