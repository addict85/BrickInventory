#!/usr/bin/env node
'use strict';

/**
 * Every test header names its counter-checks: what was broken and which part then turned red
 * (CLAUDE.md, "Tests"). The part is quoted after "red": `→ red: “a second click …”`. This check finds
 * each such quote and requires a test of that name (or a message of an assertion) in the file, or in
 * the `x.test.js` the item names; a renamed test would otherwise leave the header pointing at nothing.
 * `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseSync } = require('@swc/core');

const TEST_DIR = path.join(__dirname, '..', '..', 'test');
const COMMENT = /^(\/\*\*?|\*\/?|\/\/)/;
/** Stands for a `${…}` of a template: matches anything. */
const WILD = '\uE000';

/** The comment lines before the first line of code, joined, without the comment marks. @param {string} source */
function header(source) {
  const lines = [];
  for (const line of source.split('\n')) {
    const t = line.trim();
    if (!t || t === "'use strict';") continue;
    if (!COMMENT.test(t)) break;
    lines.push(t.replace(/^(\/\*\*?|\*\/|\*|\/\/)\s?/, ''));
  }
  return lines.join(' ').replace(/\s+/g, ' ');
}

/** Whitespace folded, quotes and ellipses at the ends dropped. @param {string} s */
const norm = s =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^[\s…."]+|[\s…."]+$/g, '')
    .trim();

/** The text of a string or template literal; a `${…}` becomes a wildcard. @param {any} n */
function textOf(n) {
  if (n?.type === 'StringLiteral') return n.value;
  if (n?.type === 'TemplateLiteral') return n.quasis.map((/** @type {any} */ q) => q.cooked ?? q.raw).join(WILD);
  return null;
}

/** The name of a test(), it(), describe() or t.test() call, else null. @param {any} n */
function testName(n) {
  if (n.type !== 'CallExpression' || !n.arguments?.[0]) return null;
  const callee = n.callee;
  const name = callee?.type === 'Identifier' ? callee.value : callee?.property?.value;
  const first = textOf(n.arguments[0].expression);
  return ['test', 'it', 'describe'].includes(name) && first !== null ? norm(first) : null;
}

/** Test names (test, it, describe, t.test) and all literals of a file, read by a parser, so an
 * apostrophe in a comment cannot shift the quotes. @param {string} source */
function strings(source) {
  /** @type {string[]} */
  const names = [];
  /** @type {string[]} */
  const all = [];
  const visit = (/** @type {any} */ n) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n !== 'object') return;
    const text = textOf(n);
    if (text !== null) all.push(norm(text));
    const name = testName(n);
    if (name !== null) names.push(name);
    for (const v of Object.values(n)) if (v && typeof v === 'object') visit(v);
  };
  if (source) visit(parseSync(source, { syntax: 'ecmascript', script: true }));
  return { names, all };
}

/** The quote and a fixed piece share at least `min` characters at an edge, or one holds the other. */
function overlaps(/** @type {string} */ quote, /** @type {string} */ piece, min = 8) {
  if (piece.length < min && quote.length > piece.length) return false;
  if (quote.includes(piece) || piece.includes(quote)) return true;
  for (let k = Math.min(quote.length, piece.length); k >= min; k--)
    if (piece.endsWith(quote.slice(0, k)) || piece.startsWith(quote.slice(-k))) return true;
  return false;
}

/** Does the quote stand in the name? A `${…}` matches anything, so a fixed piece must meet the quote.
 * Long templates are code, not messages. @param {string} quote @param {string} name @returns {boolean} */
function matches(quote, name) {
  // An ellipsis inside the quote leaves out words of the name.
  if (quote.includes('…')) return quote.split('…').every(p => matches(norm(p), name));
  if (!name.includes(WILD)) return name.includes(quote);
  if (name.length > 400) return false;
  const pieces = name.split(WILD);
  let at = 0;
  const inOrder = pieces.every(p => {
    at = quote.indexOf(p, at);
    if (at < 0) return false;
    at += p.length;
    return true;
  });
  return inOrder || name.replaceAll(WILD, '').includes(quote) || pieces.some(p => overlaps(quote, p));
}

/** The quoted parts after "red", with the test file they refer to. @param {string} text @param {string} own */
function quotedParts(text, own) {
  const parts = [];
  const red =
    /\bred\b(?:[^“„"(]{0,60}?\b([\w-]+\.test\.js))?[^“„"(]{0,60}?[“„"]([^”“"]{3,}?)[”“"]((?:\s*(?:,|and|or)\s*[“„"][^”“"]{3,}?[”“"])*)/g;
  for (const m of text.matchAll(red)) {
    const file = m[1] || own;
    parts.push({ file, quote: m[2] ?? '' });
    for (const more of (m[3] ?? '').matchAll(/[“„"]([^”“"]{3,}?)[”“"]/g)) parts.push({ file, quote: more[1] ?? '' });
  }
  return parts;
}

/** Items whose broken value is quoted with the same text as the red part (`X again “a” → red: “a”`): a
 * search-and-replace over the header, not a measured counter-check. @param {string} text */
function echoedParts(text) {
  const echo = /[“„"]([^”“"]{3,}?)[”“"]\s*→\s*red\b[^“„"(]{0,20}?[“„"]([^”“"]{3,}?)[”“"]/g;
  return [...text.matchAll(echo)].filter(m => norm(m[1] ?? '') === norm(m[2] ?? '')).map(m => norm(m[2] ?? ''));
}

/** Test files under dir, relative with forward slashes. @param {string} dir */
function testFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map(f => f.split(path.sep).join('/'))
    .filter(f => f.endsWith('.test.js'))
    .sort();
}

/**
 * A header names another file by its name alone, so a name may stand only once in the tree.
 * @param {string[]} files
 */
function namesOnce(files) {
  /** @type {string[]} */
  const out = [];
  /** @type {Map<string, string>} */
  const byName = new Map();
  for (const f of files) {
    const seen = byName.get(path.posix.basename(f));
    if (seen) out.push(`${f}: the name is taken by ${seen}; a counter-check could not tell them apart`);
    else byName.set(path.posix.basename(f), f);
  }
  return { byName, out };
}

/** @param {string} dir @returns {string[]} one line per quote that names nothing */
function staleQuotes(dir = TEST_DIR) {
  /** @type {Map<string, string[]>} */
  const parsed = new Map();
  const read = (/** @type {string} */ f) => {
    const file = path.join(dir, f);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  const known = (/** @type {string} */ f) => {
    let k = parsed.get(f);
    if (!k) {
      const own = strings(read(f));
      // Messages of the helpers the file requires count as its own (shared view lists, checks).
      const helpers = [...read(f).matchAll(/require\(['"](?:\.\.?\/)+(helpers\/[\w-]+)(?:\.js)?['"]\)/g)].flatMap(
        h => strings(read(`${h[1]}.js`)).all,
      );
      k = [...own.names, ...own.all, ...helpers];
      parsed.set(f, k);
    }
    return k;
  };
  const files = testFiles(dir);
  const { byName, out } = namesOnce(files);
  for (const f of files) {
    for (const q of echoedParts(header(read(f))))
      out.push(`${f}: “${q}” is both the broken value and the red part; name what was broken`);
    for (const { file, quote } of quotedParts(header(read(f)), f)) {
      const target = file === f ? f : (byName.get(file) ?? file);
      const q = norm(quote);
      if (q.length >= 3 && !known(target).some(n => matches(q, n)))
        out.push(`${f}: “${q}” is no test or message in ${target}`);
    }
  }
  return out;
}

module.exports = { staleQuotes, quotedParts, header };

if (require.main === module) {
  const stale = staleQuotes();
  if (stale.length) {
    console.error(`Counter-checks name parts that do not exist (${stale.length}):\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
}
