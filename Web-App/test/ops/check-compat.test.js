/**
 * scripts/checks/check-compat.js on planted trees: a fallback whose removeAfter the package version has
 * reached is reported, as are an entry without a marker and a marker without an entry; a tree where all
 * agree passes.
 *
 * Counter-checks (each alone):
 *   A  `compare(current, due) >= 0` turned into `> 0` → red: “a fallback due with this version is reported”
 *   B  the loop over `found` removed → red: “a marker without an entry and an entry without a marker are reported”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { check } = require('../../scripts/checks/check-compat.js');

/** @param {string} version @param {{ id: string, removeAfter: string }[]} entries @param {Record<string, string>} files */
function run(version, entries, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-compat-'));
  const all = {
    'package.json': JSON.stringify({ version }),
    'compat.json': JSON.stringify({ entries: entries.map(e => ({ ...e, why: 'planted' })) }),
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  try {
    return check(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const MARKED = { 'src/a.ts': '// compat: old-name\nexport const a = 1;\n' };

test('a tree whose fallbacks are not yet due passes', () => {
  assert.deepEqual(run('1.4.2', [{ id: 'old-name', removeAfter: '2.0.0' }], MARKED), []);
});

test('a fallback due with this version is reported', () => {
  assert.deepEqual(run('2.0.0', [{ id: 'old-name', removeAfter: '2.0.0' }], MARKED), [
    'compat.json: old-name was due with 2.0.0 (now 2.0.0); remove the fallback',
  ]);
});

test('a marker without an entry and an entry without a marker are reported', () => {
  assert.deepEqual(
    run('1.0.0', [{ id: 'gone', removeAfter: '2.0.0' }], { ...MARKED, 'scripts/ops/x.sh': '# nothing\n' }),
    [
      'compat.json: gone has no `compat: gone` marker in the code',
      'src/a.ts: marker compat: old-name has no entry in compat.json',
    ],
  );
});
