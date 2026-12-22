#!/usr/bin/env node
'use strict';
/**
 * The cheap half of the counter-check rule, for every pull request (no test runs):
 *   - a test file added or changed since <base> has at least one patch under test-counterchecks/;
 *   - every patch names its broken code (`Breaks:`) and at least one red test (`Red:`), touches no test
 *     file, still applies to the tree, and its letter stands in the counter-checks of the test's header;
 *   - no patch directory outlives its test file;
 *   - the header of a changed test names no code that is gone (stale-heads.js).
 * A change only to comment lines is no change of the test: it needs no patch.
 * The expensive half, running the tests, is run.js.
 *
 *   node tools/counterchecks/check.js [--base <ref>]
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, isTestFile, git, patchDirOf, allPatches, header, parsePatch } = require('./lib');
const { staleFindings } = require('./stale-heads');

const args = process.argv.slice(2);
const baseAt = args.indexOf('--base');
const base = baseAt >= 0 ? args[baseAt + 1] : undefined;

/** Whether the diff of a test file touches more than comment and blank lines. @param {string} base @param {string} file */
function changesCode(base, file) {
  const diff = git('diff', '-U0', `${base}...HEAD`, '--', file);
  if (/^new file mode/m.test(diff)) return true;
  return diff
    .split('\n')
    .filter(l => /^[+-](?![+-]{2} )/.test(l))
    .map(l => l.slice(1).trim())
    .some(l => l !== '' && !/^(\/\*|\*|\/\/)/.test(l));
}

function main() {
  const problems = [];
  const patches = allPatches();
  for (const p of patches) {
    const testPath = path.join(ROOT, p.test);
    if (!fs.existsSync(testPath)) {
      problems.push(`${p.file}: its test ${p.test} no longer exists (renamed? move the directory along)`);
      continue;
    }
    const { breaks, red, touched } = parsePatch(fs.readFileSync(path.join(ROOT, p.file), 'utf8'));
    if (!breaks) problems.push(`${p.file}: no "Breaks:" line saying what the patch breaks`);
    if (!red.length) problems.push(`${p.file}: no "Red:" line naming the test that must fail`);
    if (!touched.length) problems.push(`${p.file}: contains no diff`);
    for (const t of touched) if (isTestFile(t)) problems.push(`${p.file}: changes the test file ${t}; a counter-check breaks code`);
    const check = spawnSync('git', ['apply', '--check', p.file], { cwd: ROOT, encoding: 'utf8' });
    if (check.status !== 0) problems.push(`${p.file}: no longer applies: ${check.stderr.trim().split('\n')[0]}`);
    const head = header(fs.readFileSync(testPath, 'utf8'));
    if (!head.some(l => new RegExp(`^${p.letter}\\b`).test(l.trim())))
      problems.push(`${p.file}: the header of ${p.test} lists no counter-check ${p.letter}`);
  }
  if (base) {
    const changed = git('diff', '--name-only', '--diff-filter=AMR', `${base}...HEAD`).split('\n').filter(isTestFile);
    const covered = new Set(patches.map(p => p.test));
    for (const t of changed.filter(t => changesCode(base, t)))
      if (!covered.has(t)) problems.push(`${t}: new or changed test without a patch in ${patchDirOf(t)}/<letter>.patch`);
    problems.push(...staleFindings(changed));
  }
  if (problems.length) {
    console.error(`Counter-check patches (${problems.length} finding(s)):\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`${patches.length} counter-check patches apply and are complete.`);
}

main();
