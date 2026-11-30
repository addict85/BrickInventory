/**
 * The index of the fix history and the parts in CHANGELOG/ must match.
 *
 * Counter-check: a file name in the table of CHANGELOG/README.md misspelled → red “every part is in the index and vice versa”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT } = require('./helpers/sources');
const INDEX = path.join(ROOT, 'CHANGELOG', 'README.md');
const DIR = path.join(ROOT, 'CHANGELOG');

/** The file names the table in the index names. */
function fromTable() {
  const src = fs.readFileSync(INDEX, 'utf8');
  return [...src.matchAll(/^\|\s*\[([^\]]+\.md)\]\([^)]+\)/gm)].map(m => m[1]);
}

/** The files that really exist. */
function onDisk() {
  return fs
    .readdirSync(DIR)
    .filter(f => f.endsWith('.md') && f !== 'README.md')
    .sort();
}

test('every part is in the index and vice versa', () => {
  const table = fromTable().sort();
  const disk = onDisk();

  assert.ok(disk.length >= 5, `Only ${disk.length} parts found — is the history still in CHANGELOG/?`);
  assert.deepEqual(table, disk, 'Table in CHANGELOG/README.md and folder CHANGELOG/ drift apart');
});

test('no addendum is in two parts', () => {
  const seen = new Map(); // number → file
  const twice = [];
  for (const f of onDisk()) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    for (const m of src.matchAll(/^## Nachtrag (\d+)\b/gm)) {
      const n = Number(m[1]);
      if (seen.has(n)) twice.push(`Nachtrag ${n}: ${seen.get(n)} and ${f}`);
      else seen.set(n, f);
    }
  }
  assert.deepEqual(twice, [], `Addendum filed several times:\n  ${twice.join('\n  ')}`);

  // Lower bound for the same reason as in require-exports.test.js: if the
  // search pattern breaks (say because headings are named differently), this rule would
  // silently check nothing anymore and stay green.
  assert.ok(seen.size > 100, `Only ${seen.size} numbered addenda found — does the pattern still match?`);
});

test('the file name matches the content', () => {
  // The occasion: when adding entries 148–153, entries
  // 151, 152 and 153 landed in `12-nachtraege-126-150.md`. All previous checks
  // stayed green — the numbers did not overlap, every file was in the
  // index, every reference was right. Only the file was named something other than …
  const beside = [];
  for (const f of onDisk()) {
    const span = f.match(/nachtraege-(\d+)-(\d+)\.md$/);
    if (!span) continue; // 01-frueh-N.md
    const [from, until] = [Number(span[1]), Number(span[2])];
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    for (const m of src.matchAll(/^## Nachtrag (\d+)\b/gm)) {
      const n = Number(m[1]);
      if (n < from || n > until) beside.push(`${f} contains Nachtrag ${n} (span ${from}–${until})`);
    }
  }
  assert.deepEqual(
    beside,
    [],
    `Entry in the wrong file — when crossing a boundary of twenty-five a new file must be created:\n  ${beside.join('\n  ')}`,
  );
});

test('every part names at the start where it belongs', () => {
  const without = onDisk().filter(
    f => !fs.readFileSync(path.join(DIR, f), 'utf8').slice(0, 400).includes('(README.md)'),
  );
  assert.deepEqual(without, [], `These parts do not link back to the index: ${without.join(', ')}`);
});

test('the index itself stays short', () => {
  // The whole purpose of the split. 20 KB is generous — the table grows
  // by one line per 25 addenda.
  const kb = fs.statSync(INDEX).size / 1024;
  assert.ok(
    kb < 20,
    `CHANGELOG/README.md has grown to ${kb.toFixed(0)} KB again — ` +
      'do the new entries belong in a part under CHANGELOG/?',
  );
});
