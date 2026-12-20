/**
 * scripts/checks/check-compat.js on planted trees: a fallback whose removeAfter the package version has
 * reached is reported, as are an entry without a marker and a marker without an entry; a tree where all
 * agree passes.
 *
 * Counter-checks (each alone):
 *   A  `compare(current, due) >= 0` turned into `> 0` → red: “a fallback due with this version is reported”
 *   B  the loop over `found` removed → red: “a marker without an entry and an entry without a marker are reported”
 *   C  (18.12.2026) the promiseEnded() call removed → red: “a fallback whose promised day has come is reported”;
 *      `today >= promisedUntil` turned into `>` → red: the same (the day itself passes)
 *   D  the sunsetProblems() call removed → red: “a fallback without a sunset or past it is reported”;
 *      `today >= e.sunset` turned into `>` → red: the same (the sunset day itself passes)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { check } = require('../../scripts/checks/check-compat.js');

/** @param {string} version @param {{ id: string, removeAfter: string, promisedUntil?: string, sunset?: string | null }[]} entries
 * @param {Record<string, string>} files @param {string} [today] */
function run(version, entries, files, today = '2027-06-01') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-compat-'));
  const all = {
    'package.json': JSON.stringify({ version }),
    'compat.json': JSON.stringify({ entries: entries.map(e => ({ sunset: '2099-01-01', ...e, why: 'planted' })) }),
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  try {
    return check(dir, today);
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

test('a fallback whose promised day has come is reported, the day before it passes', () => {
  const entries = [{ id: 'old-name', removeAfter: '2.0.0', promisedUntil: '2028-01-01' }];
  assert.deepEqual(run('1.9.0', entries, MARKED, '2027-12-31'), []);
  assert.deepEqual(run('1.9.0', entries, MARKED, '2028-01-01'), [
    'compat.json: old-name was promised until 2028-01-01; remove the fallback',
  ]);
  assert.deepEqual(run('1.9.0', [{ ...entries[0], promisedUntil: 'Januar 2028' }], MARKED), [
    'compat.json: old-name promisedUntil Januar 2028 is no date (YYYY-MM-DD)',
  ]);
});

test('a fallback without a sunset or past it is reported', () => {
  assert.deepEqual(run('1.0.0', [{ id: 'old-name', removeAfter: '2.0.0', sunset: null }], MARKED), [
    'compat.json: old-name needs a sunset date (YYYY-MM-DD)',
  ]);
  const entries = [{ id: 'old-name', removeAfter: '2.0.0', sunset: '2027-06-01' }];
  assert.deepEqual(run('1.0.0', entries, MARKED, '2027-05-31'), []);
  assert.deepEqual(run('1.0.0', entries, MARKED, '2027-06-01'), [
    'compat.json: old-name reached its sunset 2027-06-01; remove the fallback',
  ]);
  assert.deepEqual(run('1.0.0', [{ ...entries[0], promisedUntil: '2027-07-01' }], MARKED, '2027-05-31'), [
    'compat.json: old-name sunset 2027-06-01 is before promisedUntil 2027-07-01',
  ]);
});
