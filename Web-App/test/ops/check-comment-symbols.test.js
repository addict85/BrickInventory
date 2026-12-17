/**
 * scripts/checks/check-comment-symbols.js on planted files: a name in a comment must exist as code somewhere;
 * names in code, tests and SQL count as known, names that only occur in comments do not.
 *
 * Counter-checks (measured 12.12.2026 and 16.12.2026, each alone):
 *   A  staleIn() skips every name (the known-check always true) → red: “a renamed field in a comment is reported”
 *   B  comment names counted as known (names from the comment text added) → red: “a renamed field in a comment is reported”
 *   C  the bare camelCase scan removed → red: “a bare camelCase word is checked, prose and JSDoc tags are not”
 *   D  the SQL/JSON words not read → red: “names from code, tests and SQL pass”
 *   E  (16.12.2026) the scan of bare calls removed → red:
 *      “a bare call names a function in any spelling, a plural in parentheses does not”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { staleNames } = require('../../scripts/checks/check-comment-symbols.js');

/** @param {Record<string, string>} files */
function check(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comment-symbols-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return staleNames({ root: dir, checked: ['src'], code: ['src', 'test'], words: ['db'] });
}

test('a renamed field in a comment is reported', () => {
  const stale = check({
    'src/run.ts': [
      '/** A second signal finds `endedBecomes`. */',
      'interface Run { ending: boolean }',
      'export const run: Run = { ending: false };',
    ].join('\n'),
  });
  assert.deepEqual(stale, ['src/run.ts:1: `endedBecomes` names nothing in the code']);
});

test('names from code, tests and SQL pass', () => {
  const stale = check({
    'src/a.ts': [
      '/** Calls `helperFromTest()` and reads `from_qr` and `TOKEN_IDLE_DAYS`; see prepareDatabase. */',
      "export function prepareDatabase() { return process.env['TOKEN_IDLE_DAYS']; }",
    ].join('\n'),
    'test/h.js': 'function helperFromTest() {}\nmodule.exports = { helperFromTest };\n',
    'db/0001.sql': 'ALTER TABLE device_keys ADD from_qr boolean;\n',
  });
  assert.deepEqual(stale, []);
});

test('a bare camelCase word is checked, prose and JSDoc tags are not', () => {
  const stale = check({
    'src/c.ts': [
      '/** Twin of manuellesTeilAnlegen. Runs on iOS and macOS too.',
      ' * @typeParam T the response */',
      'export function addManualPart<T>(x: T): T { return x; }',
    ].join('\n'),
  });
  assert.deepEqual(stale, ['src/c.ts:1: `manuellesTeilAnlegen` names nothing in the code']);
});

test('a bare call names a function in any spelling, a plural in parentheses does not', () => {
  const stale = check({
    'src/d.ts': [
      '/** Calls ladeSets() and Konto.pruefe(uid) before helper(k, uid); one item(s) per row. */',
      'export function helper(k: number, uid: number) { return k + uid; }',
    ].join('\n'),
  });
  assert.deepEqual(stale, [
    'src/d.ts:1: `ladeSets` names nothing in the code',
    'src/d.ts:1: `Konto` names nothing in the code',
    'src/d.ts:1: `pruefe` names nothing in the code',
  ]);
});
