/**
 * scripts/checks/check-imports.js on planted files: two import statements from one module in one file are
 * reported; a type-only import next to the value import of the same module is not.
 *
 * Counter-checks (measured 13.12.2026, each alone):
 *   A  the key without the type-only prefix → red: “a type import next to the value import passes”
 *   B  `n > 1` turned into `n > 2` → red: “two imports from one module are reported”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findings } = require('../../scripts/checks/check-imports.js');

/** @param {Record<string, string>} files */
function check(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-imports-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  try {
    return findings({ root: dir, checked: ['src', 'public/js'] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('two imports from one module are reported', () => {
  assert.deepEqual(
    check({
      'public/js/view.js': "import { a } from './dom.js';\nimport { b } from './dom.js';\nexport const c = a + b;\n",
    }),
    ['public/js/view.js: imports ./dom.js more than once; merge the statements'],
  );
});

test('a type import next to the value import passes', () => {
  assert.deepEqual(
    check({
      'src/area.ts':
        "import type { Row } from './rows';\nimport { read } from './rows';\nexport const r: Row = read();\n",
    }),
    [],
  );
});
