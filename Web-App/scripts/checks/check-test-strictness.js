#!/usr/bin/env node
'use strict';
/**
 * The tests are type-checked with strictNullChecks, except the old files listed in
 * test/strictness-exceptions.json (noImplicitAny holds for all of them via tsconfig.test.json). tsc cannot
 * switch an option per file, so this runs tsc once per option and holds the list to what still fails: an error in a file not listed fails, a listed file
 * that passes must leave the list, and a file added after the list was made may not join it. New
 * tests are therefore strict, and the list only shrinks.
 *
 * Call: node scripts/checks/check-test-strictness.js [--write]  (--write: rewrite the list as measured)
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const LIST = path.join(ROOT, 'test', 'strictness-exceptions.json');
const OPTIONS = /** @type {const} */ (['strictNullChecks']);

/** Files with errors when only `option` is switched on. @param {string} option @returns {Map<string, string[]>} */
function failing(option) {
  const r = spawnSync(
    process.execPath,
    [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.test.json', `--${option}`, 'true'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  /** @type {Map<string, string[]>} */
  const out = new Map();
  for (const line of r.stdout.split('\n')) {
    const m = /^(\S+?)\(\d+,\d+\): error TS/.exec(line);
    if (m?.[1]) out.set(m[1], [...(out.get(m[1]) ?? []), line]);
  }
  if (r.status !== 0 && !out.size)
    throw new Error(`tsc --${option} failed without file errors:\n${r.stdout}${r.stderr}`);
  return out;
}

/** Test files added to git after the list's date: they may not be exceptions. @param {string} since */
function addedSince(since) {
  // A shallow checkout (depth 1 in CI) shows every file as added by its one commit.
  const shallow = spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: ROOT, encoding: 'utf8' });
  if (shallow.stdout.trim() === 'true') return new Set();
  const r = spawnSync('git', ['log', '--diff-filter=A', '--name-only', '--format=', `--since=${since}`, '--', 'test'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  // Without git (an image build) the rest of the check still holds.
  if (r.status !== 0) return new Set();
  return new Set(
    r.stdout
      .split('\n')
      .filter(Boolean)
      .map(f => f.replace(/^Web-App\//, '')),
  );
}

/** @param {string} option @param {Map<string, string[]>} fails @param {string[]} listed */
function unlisted(option, fails, listed) {
  return [...fails]
    .filter(([file]) => !listed.includes(file))
    .map(
      ([file, errors]) =>
        `${file} fails --${option} (${errors.length}); fix it, new tests are strict:\n  ${errors.slice(0, 3).join('\n  ')}`,
    );
}

/** @param {{ since: string } & Record<string, string[] | string>} list @param {Record<string, Map<string, string[]>>} measured
 * @param {Set<string>} added @returns {string[]} */
function problems(list, measured, added) {
  const found = [];
  for (const option of OPTIONS) {
    const listed = /** @type {string[]} */ (list[option] ?? []);
    const fails = measured[option] ?? new Map();
    found.push(...unlisted(option, fails, listed));
    for (const file of listed) {
      if (!fails.has(file)) found.push(`${file} passes --${option}: remove it from test/strictness-exceptions.json`);
      if (added.has(file)) found.push(`${file} is newer than the list (${list.since}); it may not be an exception`);
    }
  }
  return found;
}

if (require.main === module) {
  const measured = Object.fromEntries(OPTIONS.map(o => [o, failing(o)]));
  if (process.argv.includes('--write')) {
    /** @type {Record<string, any>} */
    let old = {};
    try {
      old = JSON.parse(fs.readFileSync(LIST, 'utf8'));
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e;
    }
    /** @type {Record<string, any>} */
    const list = {
      $comment:
        'Test files not yet strict for the option; only ever shrinks (scripts/checks/check-test-strictness.js).',
      since: old.since ?? new Date().toISOString().slice(0, 10),
      ...Object.fromEntries(OPTIONS.map(o => [o, [...(measured[o]?.keys() ?? [])].sort()])),
    };
    fs.writeFileSync(LIST, `${JSON.stringify(list, null, 2)}\n`);
    console.log(`[test-strictness] written: ${OPTIONS.map(o => `${o} ${list[o].length}`).join(', ')}`);
  } else {
    const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
    const found = problems(list, measured, addedSince(list.since));
    if (found.length) {
      console.error(`[test-strictness] ${found.join('\n[test-strictness] ')}`);
      process.exit(1);
    }
    console.log(`[test-strictness] strict except ${OPTIONS.map(o => `${list[o].length} file(s) for ${o}`).join(', ')}`);
  }
}

module.exports = { problems };
