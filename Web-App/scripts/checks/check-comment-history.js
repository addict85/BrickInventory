#!/usr/bin/env node
'use strict';

/**
 * Comments say why the code is as it is; its history (dates, rounds, what stood there before, measured
 * numbers) belongs in the commit message, where git log and git blame find it (CLAUDE.md). Reads the
 * comments of every source file outside test/ and fails on such a phrase. Part of `npm run lint`.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const SEARCHED = [
  'server.ts',
  'src',
  'routes',
  'startup',
  'db',
  'jobs',
  'clients',
  'scripts',
  'public/js',
  'public/i18n.js',
];
const SKIPPED = [
  'db/migrations/',
  'db/rows.ts',
  'public/js/chunks/',
  'public/js/app.bundle.js',
  'public/js/share.bundle.js',
];

/** What history looks like in a comment. */
const HISTORY = [
  { what: 'a date', pattern: /\b\d{1,2}\.\d{1,2}\.\d{4}\b|\b20\d\d-\d\d-\d\d\b|\(\d{1,2}\.\d{1,2}\.\)/ },
  { what: 'a round', pattern: /\b(?:round|Runde)\s+\d+|\bbefore round\b/i },
  { what: 'what used to be', pattern: /\bused to\b|\bpreviously\b/i },
  // A limit with its unit says why ("at most 16 KB"); a measurement says when it was taken.
  {
    what: 'a measured value',
    pattern:
      /\b(?:measured|gemessen|costs?|took|takes)\b[^.;]{0,40}?\d+(?:[.,]\d+)?\s?(?:ms|s|MB|KB|GB)\b|\d+(?:[.,]\d+)?\s?(?:ms|s|MB|KB|GB)\s+instead of\b|\b(?:at|bei)\s+\d[\d,'’]*\s+(?:sets|Sets|parts|Teilen|files)\b|\d+(?:[.,]\d+)?\s?(?:MB|KB) of nodes\b/,
  },
];

/**
 * A date that is part of the subject, not of the history. Each entry names the file and the text, and why.
 * @type {{ file: string, text: string, why: string }[]}
 */
const ALLOWED = [
  { file: 'src/devices/attestation/googleRoots.ts', text: 'valid until 2042-03-15', why: "the root's own expiry" },
  { file: 'src/devices/attestation/googleRoots.ts', text: 'valid until 2035-07-15', why: "the root's own expiry" },
  {
    file: 'src/sets/csvImport/csvImport.ts',
    text: '05.03.2026 is the 5th of March',
    why: 'an example of the date form read',
  },
];

/** After these a slash starts a regular expression, not a division. */
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of))\s*$/;

/** The end of a string, template or character class opened at `k`. @param {string} s @param {number} k */
function skipQuoted(s, k) {
  const quote = s[k];
  for (let j = k + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') j++;
    else if (c === quote) return j;
    else if (quote === '`' && c === '$' && s[j + 1] === '{') j = closingBrace(s, j + 2);
  }
  return s.length;
}

/** The brace closing a substitution opened before `from`; strings inside it are skipped. @param {string} s @param {number} from */
function closingBrace(s, from) {
  let depth = 1;
  for (let k = from; k < s.length; k++) {
    const c = s[k];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return k;
    else if (c === '`' || c === "'" || c === '"') k = skipQuoted(s, k);
  }
  return s.length;
}

/** The end of a regular expression literal opened at `k`. @param {string} s @param {number} k */
function skipRegex(s, k) {
  let inClass = false;
  for (let j = k + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') j++;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if ((c === '/' && !inClass) || c === '\n') return j;
  }
  return s.length;
}

/** The comment starting at `i`, or null. @param {string} s @param {number} i */
function commentAt(s, i) {
  const next = s[i + 1];
  if (s[i] !== '/' || (next !== '/' && next !== '*')) return null;
  const end = next === '/' ? s.indexOf('\n', i) : s.indexOf('*/', i + 2) + 2;
  return end <= 1 || end === -1 ? s.length : end;
}

/** Where code continues after the character at `i`: past a string, template or regular expression.
 * @param {string} s @param {number} i @param {string} prev */
function skipLiteral(s, i, prev) {
  const c = s[i];
  if (c === "'" || c === '"' || c === '`') return skipQuoted(s, i);
  if (c === '/' && BEFORE_REGEX.test(prev)) return skipRegex(s, i);
  return i;
}

/** The comments of a source text, with their first line. @param {string} s */
function comments(s) {
  /** @type {{ text: string, line: number }[]} */
  const out = [];
  let prev = '';
  for (let i = 0; i < s.length; i++) {
    const stop = commentAt(s, i);
    if (stop !== null) {
      out.push({ text: s.slice(i, stop), line: s.slice(0, i).split('\n').length });
      i = stop - 1;
      continue;
    }
    const c = s[i] ?? '';
    i = skipLiteral(s, i, prev);
    if (!/\s/.test(c)) prev = (prev + c).slice(-8);
  }
  return out;
}

/** @param {string} root @param {string} rel @param {string[]} out */
function collect(root, rel, out) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs) || SKIPPED.some(x => rel === x || rel.startsWith(x))) return out;
  if (!fs.statSync(abs).isDirectory()) {
    if (/\.(ts|js|cjs|mjs)$/.test(rel)) out.push(rel);
    return out;
  }
  for (const e of fs.readdirSync(abs, { withFileTypes: true }))
    if (e.name !== 'node_modules' && e.name !== 'vendor') collect(root, `${rel}/${e.name}`, out);
  return out;
}

/** @param {string} rel @param {string} text */
const allowed = (rel, text) => ALLOWED.some(a => a.file === rel && text.includes(a.text));

/** @param {string} root @returns {string[]} the findings */
function check(root) {
  const findings = [];
  for (const rel of SEARCHED.flatMap(r => collect(root, r, []))) {
    for (const { text, line } of comments(fs.readFileSync(path.join(root, rel), 'utf8'))) {
      for (const { what, pattern } of HISTORY) {
        const m = pattern.exec(text);
        if (m && !allowed(rel, text)) findings.push(`${rel}:${line}: ${what} in a comment (“${m[0]}”)`);
      }
    }
  }
  for (const a of ALLOWED) {
    const file = path.join(root, a.file);
    if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').includes(a.text))
      findings.push(`check-comment-history.js: allowance “${a.text}” matches nothing in ${a.file}; remove it`);
  }
  return findings;
}

if (require.main === module) {
  const findings = check(ROOT);
  if (findings.length) {
    console.error(
      `[comment-history] ${findings.length} comment(s) tell history; say why, the history goes in the commit:\n  ${findings.join('\n  ')}`,
    );
    process.exit(1);
  }
  console.log('[comment-history] no comment tells history');
}

module.exports = { check, comments };
