#!/usr/bin/env node
'use strict';

/**
 * One import statement per module and file: three imports from the same file read as three
 * dependencies, and the next edit adds a fourth. A type-only import may stand next to the value
 * import of the same module (relative-import-type.grit wants them apart). Biome's organizeImports
 * would merge too, but also re-sort every file. `npm run lint` runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseSync } = require('@swc/core');

const ROOT = path.join(__dirname, '..', '..');
const CHECKED = ['server.ts', 'src', 'routes', 'jobs', 'db', 'clients', 'startup', 'public/js', 'public/i18n.js'];
const SKIP = /(?:^|\/)(?:node_modules|dist|coverage|fixtures|chunks|migrations)(?:\/|$)|\.bundle\.js$/;

/** @param {string} root @param {string} p @returns {string[]} */
function walk(root, p) {
  const abs = path.resolve(root, p);
  if (SKIP.test(abs) || !fs.existsSync(abs)) return [];
  if (fs.statSync(abs).isFile()) return /\.(ts|js)$/.test(abs) && !abs.endsWith('.d.ts') ? [abs] : [];
  return fs.readdirSync(abs).flatMap(f => walk(root, path.join(p, f)));
}

/** Modules imported more than once (per kind: type-only or value) in one source. @param {string} file @param {string} source */
function duplicates(file, source) {
  const ast = parseSync(source, { syntax: file.endsWith('.ts') ? 'typescript' : 'ecmascript', target: 'es2022' });
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const item of ast.body) {
    if (item.type !== 'ImportDeclaration') continue;
    const key = `${item.typeOnly ? 'type ' : ''}${item.source.value}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([key]) => key);
}

/** @param {{ root?: string, checked?: string[] }} [o] @returns {string[]} */
function findings(o = {}) {
  const root = o.root ?? ROOT;
  const out = [];
  for (const p of o.checked ?? CHECKED)
    for (const file of walk(root, p))
      for (const key of duplicates(file, fs.readFileSync(file, 'utf8')))
        out.push(`${path.relative(root, file)}: imports ${key} more than once; merge the statements`);
  return out;
}

if (require.main === module) {
  const found = findings();
  if (found.length) {
    process.stderr.write(`${found.join('\n')}\n\n${found.length} duplicate import(s)\n`);
    process.exit(1);
  }
  process.stdout.write('✔ one import per module\n');
}

module.exports = { findings };
