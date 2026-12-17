/**
 * scripts/checks/check-counter-checks.js on planted test files: a quote after the word red must name a test or an
 * assertion message of the file (or of the file the item names); a renamed test is reported.
 *
 * Counter-checks (measured 11.12.2026, each alone):
 *   A  matches() always true → red: “a quote that names no test is reported”
 *   B  the `x.test.js` of the item ignored (always the own file) → red: “a quote may point into another file”
 *   C  the ellipsis branch of matches() removed → red: “a start, a middle part and an assertion message pass”
 *   D  (12.12.2026) the lookup by name dropped (the item's file read beside the own one) → red: “a quote may
 *      point into a file in another folder”
 *   E  (12.12.2026) the check for a name taken twice removed → red: “a test file name stands once in the tree”
 *   F  (13.12.2026) echoedParts() returning nothing → red: “a broken value quoted like the red part is reported”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { staleQuotes } = require('../../scripts/checks/check-counter-checks.js');

/** @param {Record<string, string>} files */
function folder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'counter-checks-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const body = `const test = require('node:test');
test('the latch opens again even after an error', () => {});
test(\`\${'x'} rows are counted\`, () => { assert.ok(true, 'the preview does not come'); });
`;

test('a quote that names no test is reported', () => {
  const dir = folder({
    'a.test.js': `/**\n * Counter-checks:\n *   A  … → red: “the latch closes for good”\n */\n${body}`,
  });
  assert.deepEqual(staleQuotes(dir), ['a.test.js: “the latch closes for good” is no test or message in a.test.js']);
});

test('a start, a middle part and an assertion message pass', () => {
  const header = `/**\n * Counter-checks:\n *   A  … → red: “the latch opens …”\n *   B  … → red: “the latch … an error”\n *   C  … → red: “the preview does not come”\n *   D  … → red: “7 rows are counted”\n */\n`;
  assert.deepEqual(staleQuotes(folder({ 'a.test.js': header + body })), []);
});

test('a quote may point into another file', () => {
  const dir = folder({
    'a.test.js': `/**\n * Counter-checks:\n *   A  … → red in b.test.js “the latch opens again …”\n */\nconst x = 1;\n`,
    'b.test.js': body,
  });
  assert.deepEqual(staleQuotes(dir), []);
});

test('a quote may point into a file in another folder', () => {
  const dir = folder({
    'ops/a.test.js': `/**\n * Counter-checks:\n *   A  … → red in b.test.js “the latch opens again …”\n */\nconst x = 1;\n`,
    'ui/b.test.js': body,
  });
  assert.deepEqual(staleQuotes(dir), []);
});

test('a test file name stands once in the tree', () => {
  const dir = folder({ 'ops/b.test.js': body, 'ui/b.test.js': body });
  assert.deepEqual(staleQuotes(dir), [
    'ui/b.test.js: the name is taken by ops/b.test.js; a counter-check could not tell them apart',
  ]);
});

test('a broken value quoted like the red part is reported', () => {
  const header = `/**\n * Counter-checks:\n *   A  the label again “the latch opens again even after an error” → red: “the latch opens again even after an error”\n */\n`;
  assert.deepEqual(staleQuotes(folder({ 'a.test.js': header + body })), [
    'a.test.js: “the latch opens again even after an error” is both the broken value and the red part; name what was broken',
  ]);
});
