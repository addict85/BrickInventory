'use strict';

// Which test files a run takes: a selection, all of them, or one shard split by measured durations.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** @param {string | undefined} text `i/n`, 1-based @returns {{ index: number, count: number } | null} */
function parseShard(text) {
  if (text === undefined) return null;
  const m = /^(\d+)\/(\d+)$/.exec(text);
  const index = Number(m?.[1]);
  const count = Number(m?.[2]);
  if (!m || count < 1 || index < 1 || index > count) throw new Error(`--shard expects i/n with 1 ≤ i ≤ n, not ${text}`);
  return { index, count };
}

/** Measured seconds per test file (`--durations` of a full run, merged by `--aggregate` in the CI). */
const DURATIONS = path.join(ROOT, 'scripts', 'test-durations.json');

/** @param {string} f @returns {string} the path relative to ROOT with forward slashes */
const posix = f => path.relative(ROOT, path.resolve(ROOT, f)).split(path.sep).join('/');

/** @returns {Record<string, number>} */
function readDurations(file = DURATIONS) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * The files of shard `index` of `count`, so that every shard takes about as long: the longest file
 * first to the shard with the least work so far, its cost divided by how many such files run at once.
 * A file without a measurement costs the median of its kind. The order depends only on the list and
 * the durations, so every shard computes the same split on its own.
 * @param {{ files: string[], parallel: number }[]} kinds @param {{ index: number, count: number }} s
 * @param {Record<string, number>} durations
 */
function shardFiles(kinds, s, durations = readDurations()) {
  const load = Array.from({ length: s.count }, () => 0);
  /** @type {string[][]} */
  const out = Array.from({ length: s.count }, () => /** @type {string[]} */ ([]));
  for (const { files, parallel } of kinds) {
    const known = files
      .map(f => durations[posix(f)])
      .filter(d => typeof d === 'number')
      .sort((a, b) => a - b);
    const fallback = known[Math.floor(known.length / 2)] ?? 1;
    const cost = (/** @type {string} */ f) => (durations[posix(f)] ?? fallback) / Math.max(1, parallel);
    const order = [...files].sort((a, b) => cost(b) - cost(a) || posix(a).localeCompare(posix(b)));
    for (const f of order) {
      const i = load.indexOf(Math.min(...load));
      load[i] = (load[i] ?? 0) + cost(f);
      out[i]?.push(f);
    }
  }
  return out[s.index - 1] ?? [];
}

/** Every test file in the folders under test/, sorted. */
function allTestFiles() {
  return fs
    .readdirSync(path.join(ROOT, 'test'), { recursive: true, encoding: 'utf8' })
    .filter(f => f.endsWith('.test.js'))
    .map(f => path.join('test', f))
    .sort((a, b) => posix(a).localeCompare(posix(b)));
}

/**
 * A selection as given on the command line: a directory stands for its test files, and a file that
 * is not there is looked up by its name, so `test/<file>` keeps working after a file moved into a
 * folder. A name found nowhere or twice is an error, not an empty run.
 * @param {string[]} given @param {string[]} all
 */
function resolveSelection(given, all) {
  return given.flatMap(g => {
    const rel = posix(g);
    const inside = all.filter(f => posix(f).startsWith(`${rel.replace(/\/$/, '')}/`));
    if (inside.length) return inside;
    if (fs.existsSync(path.resolve(ROOT, g))) return [g];
    const named = all.filter(f => path.basename(f) === path.basename(g));
    if (named.length !== 1)
      throw new Error(`${g}: ${named.length ? `ambiguous (${named.map(posix).join(', ')})` : 'no such test file'}`);
    return named;
  });
}

module.exports = { parseShard, posix, readDurations, shardFiles, allTestFiles, resolveSelection };
