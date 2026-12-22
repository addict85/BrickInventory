#!/usr/bin/env node
'use strict';
/**
 * Finds test headers whose counter-checks can no longer be carried out: a change whose before and after
 * are the same (`X` changed to `X`, left over from renaming the code), and type or function names the
 * code no longer contains. Usage: `node tools/counterchecks/stale-heads.js [test files…]`; without
 * files it reads every test of both apps. Exit 1 on a finding.
 */
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, isTestFile, git, header } = require('./lib');

const SOURCE =
  /^(Web-App\/(?!node_modules\/).+\.(ts|js|mjs|cjs|grit|json)|Android-App\/.+\.(kt|kts|xml)|shared\/.+\.json|\.github\/.+\.(js|sh|yml))$/;
/** Names of libraries and platforms a header may cite (an exception it expects, an option it sets). */
const FOREIGN = new Set(
  fs
    .readFileSync(path.join(__dirname, 'foreign-names.txt'), 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#')),
);

/** Code without comments, so a name that lives on only in another stale comment does not count. */
function stripComments(/** @type {string} */ text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

function codeTokens() {
  const tokens = new Set();
  for (const f of git('ls-files').split('\n').filter(f => SOURCE.test(f))) {
    let text;
    try {
      text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    } catch {
      continue; // deleted in the working tree
    }
    for (const m of stripComments(text).matchAll(/[A-Za-z_][\w]*/g)) tokens.add(m[0]);
    // A file name counts as a name too (Kotlin file without a class of that name, a script).
    tokens.add(path.basename(f).replace(/\..*$/, ''));
  }
  return tokens;
}

/** Names worth checking: CamelCase types (two humps) and camelCase members in backticks. */
function namesIn(/** @type {string} */ text) {
  const names = new Set();
  for (const m of text.matchAll(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b/g)) names.add(m[0]);
  for (const m of text.matchAll(/`([^`]+)`/g))
    for (const part of (m[1] ?? '').matchAll(/\b[a-z][a-z0-9]+[A-Z]\w*\b/g)) if (part[0].length >= 6) names.add(part[0]);
  return [...names];
}

/** `X` changed to `X`, `X` → `X`: before and after the same. */
function noOpChanges(/** @type {string} */ text) {
  const same = /(`[^`]+`|“[^”]+”|"[^"]+")\s*(?:changed to|replaced by|→|->|becomes|instead of)\s*(`[^`]+`|“[^”]+”|"[^"]+")/g;
  return [...text.matchAll(same)].filter(m => m[1] === m[2]).map(m => m[0]);
}

/** One line per stale header finding in the given test files. @param {string[]} files */
function staleFindings(files) {
  const tokens = codeTokens();
  const all = [...tokens];
  const known = (/** @type {string} */ n) => FOREIGN.has(n) || tokens.has(n) || all.some(t => t.includes(n));
  const findings = [];
  for (const f of files) {
    const file = path.join(ROOT, f);
    if (!fs.existsSync(file)) continue;
    const text = header(fs.readFileSync(file, 'utf8')).join(' ').replace(/\s+/g, ' ');
    for (const s of noOpChanges(text)) findings.push(`${f}: no change: ${s}`);
    for (const n of namesIn(text)) if (!known(n)) findings.push(`${f}: names ${n}, which the code no longer has`);
  }
  return findings;
}

module.exports = { staleFindings };

if (require.main === module) {
  const given = process.argv.slice(2);
  const files = given.length ? given.filter(isTestFile) : git('ls-files').split('\n').filter(isTestFile);
  const findings = staleFindings(files);
  for (const line of findings) console.log(line);
  if (findings.length) {
    console.error(`${findings.length} stale counter-check header(s)`);
    process.exit(1);
  }
}
