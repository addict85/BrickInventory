#!/usr/bin/env node
'use strict';

/**
 * No source file above 700 lines. The limit is far above what a cohesive file needs, so that nobody cuts one
 * topic in two to satisfy a number; whether a file of 400 lines holds one topic or two is for the review to
 * say. Covers the server, the clients, the scripts and the UI; only generated files and third-party code are
 * exempt, each with the command that writes it. Part of `npm run lint`.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const LIMIT = 700;
const SEARCHED = ['server.ts', 'src', 'routes', 'startup', 'db', 'jobs', 'clients', 'scripts', 'public'];
const SOURCE = /\.(ts|js|cjs|mjs)$/;

/** Generated or vendored, never edited by hand. */
const EXEMPT = [
  { path: 'db/rows.ts', why: 'npm run schema:rows' },
  { path: 'db/migrations/', why: 'migrations are frozen once released' },
  { path: 'public/vendor/', why: 'third-party code (scripts/copy-pdfjs.js, copy-qrcode.js)' },
  { path: 'public/locales/', why: 'language data, split per area by scripts/generate/split-locales.js' },
  { path: 'public/js/chunks/', why: 'build output (npm run build:frontend)', built: true },
  { path: 'public/js/app.bundle.js', why: 'build output (npm run build:frontend)', built: true },
  { path: 'public/js/share.bundle.js', why: 'build output (npm run build:frontend)', built: true },
  { path: 'public/color-words.js', why: 'node scripts/generate/generate-word-lists.js' },
  { path: 'public/category-words.js', why: 'node scripts/generate/generate-word-lists.js' },
  { path: 'public/part-words.js', why: 'node scripts/generate/generate-word-lists.js' },
  { path: 'public/password-rule.js', why: 'node scripts/generate/generate-password-rule.js' },
  { path: 'public/js/generic/guest-routes.js', why: 'npm run contract' },
  { path: 'public/js/generic/offline-lists.js', why: 'npm run contract' },
];

/** @param {string} rel */
const exempt = rel => EXEMPT.some(e => (e.path.endsWith('/') ? rel.startsWith(e.path) : rel === e.path));

/** @param {string} root @param {string} rel @param {string[]} out */
function collect(root, rel, out) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs) || exempt(rel)) return out;
  if (!fs.statSync(abs).isDirectory()) {
    if (SOURCE.test(rel)) out.push(rel);
    return out;
  }
  for (const e of fs.readdirSync(abs, { withFileTypes: true }))
    if (e.name !== 'node_modules') collect(root, `${rel}/${e.name}`, out);
  return out;
}

/** @param {string} text */
const lineCount = text => text.split('\n').length - (text.endsWith('\n') ? 1 : 0);

/** @param {string} root @param {number} [limit] @returns {string[]} the findings */
function check(root, limit = LIMIT) {
  const files = SEARCHED.flatMap(rel => collect(root, rel, []));
  const findings = [];
  for (const rel of files) {
    const n = lineCount(fs.readFileSync(path.join(root, rel), 'utf8'));
    if (n > limit) findings.push(`${rel}: ${n} lines, at most ${limit}; split it by topic`);
  }
  // Build output exists only after a build; every other exemption must still name a file.
  for (const e of EXEMPT)
    if (!('built' in e) && !fs.existsSync(path.join(root, e.path)))
      findings.push(`check-file-length.js: exemption ${e.path} names nothing`);
  return findings;
}

if (require.main === module) {
  const findings = check(ROOT);
  if (findings.length) {
    console.error(`[file-length] ${findings.length} file(s) too long:\n  ${findings.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`[file-length] every source file has at most ${LIMIT} lines`);
}

module.exports = { check, lineCount };
