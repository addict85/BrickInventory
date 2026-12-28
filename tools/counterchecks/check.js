#!/usr/bin/env node
'use strict';
/**
 * The cheap half of the counter-check rule, for every pull request (no test runs):
 *   - a test file added or changed since <base> names its counter-check in the header;
 *   - one about security, money, data loss or sync (needsPatch in lib.js) also has at least one patch
 *     under test-counterchecks/;
 *   - every patch names its broken code (`Breaks:`) and at least one red test (`Red:`), touches no test
 *     file, still applies to the tree, and its letter stands in the counter-checks of the test's header;
 *   - no patch directory outlives its test file;
 *   - the header of a changed test names no code that is gone (stale-heads.js).
 * A change only to comment lines is no change of the test: it needs no patch. Neither does a test moved
 * or split out of test files that the same diff removes or changes: its code was proven where it came from.
 * The expensive half, running the tests, is run.js.
 *
 *   node tools/counterchecks/check.js [--base <ref>]
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, isTestFile, needsPatch, git, patchDirOf, allPatches, header, parsePatch } = require('./lib');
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

/** Code lines of a test, string contents blanked: a renamed test or a reworded message is still the same code. */
function codeLines(/** @type {string} */ text) {
  return text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l !== '' && !/^(\/\*|\*|\/\/)/.test(l))
    .map(l => l.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '$1$1'));
}

/**
 * Whether a new test file is a move: all but a few wiring lines (the outer test's name, a shortened list
 * of subtests, a narrower destructuring) stand in test files the diff removes or changes. Such a file
 * keeps the counter-checks of its origin; a file with code of its own needs its patch.
 * @param {string} base @param {string} file @param {{ pool?: Set<string> }} cache
 */
function isMove(base, file, cache) {
  if (!cache.pool) {
    const origins = git('diff', '--name-only', '--no-renames', '--diff-filter=DM', `${base}...HEAD`)
      .split('\n')
      .filter(isTestFile);
    const mergeBase = git('merge-base', base, 'HEAD').trim();
    cache.pool = new Set(origins.flatMap(f => codeLines(git('show', `${mergeBase}:${f}`))));
  }
  const pool = cache.pool;
  const lines = codeLines(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const own = lines.filter(l => !pool.has(l)).length;
  return lines.length > 0 && own <= MOVE_SLACK && own <= lines.length * 0.1;
}
/** Lines a moved test may add: the outer test's name, its list of subtests, a narrower destructuring. */
const MOVE_SLACK = 5;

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
    const cache = {};
    for (const t of changed.filter(t => changesCode(base, t))) {
      if (!/counter-?check/i.test(header(fs.readFileSync(path.join(ROOT, t), 'utf8')).join(' ')))
        problems.push(`${t}: the header names no counter-check (what was broken, which part turned red)`);
      if (needsPatch(t) && !covered.has(t) && !isMove(base, t, cache))
        problems.push(`${t}: new or changed test about security, money, data loss or sync without a patch in ${patchDirOf(t)}/<letter>.patch`);
    }
    problems.push(...staleFindings(changed));
  }
  if (problems.length) {
    console.error(`Counter-check patches (${problems.length} finding(s)):\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`${patches.length} counter-check patches apply and are complete.`);
}

main();
