#!/usr/bin/env node
'use strict';

/**
 * The UI's types are checked, not claimed: tsc runs strict with checkJs (tsconfig.frontend.json), and two
 * escapes stay closed. No `any` in a JSDoc type, and no new cast `/** @type {X} *\/ (expr)` where a guard
 * (instanceof, elementById, queryOne) would let tsc see the type. The casts left are counted and capped;
 * `@type {const}` is a literal, not a cast. Part of `npm run typecheck:frontend`.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const SEARCHED = ['public/js', 'public/i18n.js'];
const SKIPPED = ['public/js/chunks/', 'public/js/app.bundle.js', 'public/js/share.bundle.js'];

/** Casts still in the UI; lower it when a change removes one, never raise it. */
const CAST_LIMIT = 144;

const ANY = /@(?:type|param|returns?|typedef|template|property)\s*\{[^}]*\bany\b/g;
const CAST = /\/\*\*\s*@type\s*\{(?!const\})[^}]*\}\s*\*\/\s*\(/g;

/** @param {string} root @param {string} rel @param {string[]} out */
function collect(root, rel, out) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs) || SKIPPED.some(x => rel === x || rel.startsWith(x))) return out;
  if (!fs.statSync(abs).isDirectory()) {
    if (rel.endsWith('.js')) out.push(rel);
    return out;
  }
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) collect(root, `${rel}/${e.name}`, out);
  return out;
}

/** @param {string} root */
function measure(root) {
  /** @type {string[]} */
  const anys = [];
  let casts = 0;
  for (const rel of SEARCHED.flatMap(r => collect(root, r, []))) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const m of text.matchAll(ANY)) anys.push(`${rel}:${text.slice(0, m.index).split('\n').length}`);
    casts += [...text.matchAll(CAST)].length;
  }
  return { anys, casts };
}

/** @param {string} root @param {number} [limit] @returns {string[]} the findings */
function check(root, limit = CAST_LIMIT) {
  const { anys, casts } = measure(root);
  return [
    ...anys.map(at => `${at}: any in a JSDoc type; name the type or narrow it with a guard`),
    ...(casts > limit
      ? [`${casts} JSDoc casts, at most ${limit}: use a guard (instanceof, elementById, queryOne)`]
      : []),
  ];
}

if (require.main === module) {
  const findings = check(ROOT);
  const { casts } = measure(ROOT);
  if (findings.length) {
    console.error(`[frontend-types]\n  ${findings.join('\n  ')}`);
    process.exit(1);
  }
  const room = casts < CAST_LIMIT ? `; lower CAST_LIMIT to ${casts}` : '';
  console.log(`[frontend-types] no any, ${casts} of at most ${CAST_LIMIT} casts${room}`);
}

module.exports = { check, measure };
