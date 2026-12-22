#!/usr/bin/env node
'use strict';
/**
 * A test file is named and described by what it checks, not by the review that found it: a review round,
 * a wave, a block or a finding number says nothing to the next reader and ties unrelated areas together.
 * This check rejects such words in the file name and in the header (the comment before the first code).
 * Words of the domain stay allowed: bcrypt "rounds", a CSV "round trip". `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');

const TEST_DIR = path.join(__dirname, '..', '..', 'test');

/** Name parts (split at - _ .) that name a review instead of a behaviour. */
const NAME_WORD = /^(?:waves?|welle|round|runde|blocks?|befunde?|findings?)\d*$/i;

/** Header phrases of the same kind, each with the reason it is reported. */
const HEADER_PATTERNS = /** @type {const} */ ([
  [/\b(?:round|runde|wave|welle|block)\s*\d+/i, 'a numbered round, wave or block'],
  [/\b(?:earlier|previous|later|last|this|that|next)\s+round\b/i, 'a review round'],
  [/\bbefund/i, 'a finding'],
  [/\bfindings?\s+(?:of|from|\d)/i, 'a finding'],
  [/\b(?<![-\w])(?:ux|ui|security|code) (?:review|check)\b/i, 'a review'],
  [/\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:security\s+)?review\b/i, 'a review'],
  [/(?<![\w<])[HMNW]\d{1,2}(?:\s*[–-]\s*[HMNW]?\d{1,2})?(?![\w>])/, 'a finding number'],
]);

const COMMENT = /^(\/\*\*?|\*\/?|\/\/)/;

/** The comment lines before the first line of code, without the comment marks. @param {string} source */
function header(source) {
  const lines = [];
  for (const line of source.split('\n')) {
    const t = line.trim();
    if (!t || t === "'use strict';") continue;
    if (!COMMENT.test(t)) break;
    lines.push(t.replace(/^(\/\*\*?|\*\/|\*|\/\/)\s?/, ''));
  }
  return lines;
}

/** Problems of one test file. @param {string} rel path below test/ @param {string} source @returns {string[]} */
function problemsOf(rel, source) {
  const out = [];
  const base = path.posix.basename(rel).replace(/\.test\.[jt]s$/, '');
  for (const word of base.split(/[-_.]/)) if (NAME_WORD.test(word)) out.push(`${rel}: the name says “${word}”`);
  for (const line of header(source))
    for (const [pattern, what] of HEADER_PATTERNS) {
      const m = pattern.exec(line);
      if (m) out.push(`${rel}: the header names ${what} (“${m[0]}”); say what the test checks instead`);
    }
  return out;
}

/** @param {string} dir @returns {string[]} test files below dir, relative, with forward slashes */
function testFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map(f => f.split(path.sep).join('/'))
    .filter(f => /\.test\.[jt]s$/.test(f))
    .sort();
}

module.exports = { problemsOf };

if (require.main === module) {
  const problems = testFiles(TEST_DIR).flatMap(f => problemsOf(f, fs.readFileSync(path.join(TEST_DIR, f), 'utf8')));
  if (problems.length) {
    console.error(`[test-names] ${problems.length} test file(s) name a review:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log('[test-names] test files are named by what they check');
}
