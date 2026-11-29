'use strict';
/**
 * The schema stands in ONE place — not in the request path.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/** The request path — this is where checking happens. */
const REQUEST_PATH = [
  'routes' + path.sep,
  path.join('src', 'sets', 'read.ts'),
  path.join('src', 'sets', 'delete.ts'),
  path.join('src', 'parts', 'queries.ts'),
  path.join('src', 'minifigs', 'queries.ts'),
  path.join('src', 'inventory', 'shared.ts'),
  path.join('src', 'inventory', 'metrics.ts'),
];

/** Schema statements. Only in real SQL, not in prose. */
const PATTERN = /\b(CREATE\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX|ALTER\s+TABLE)\b/i;

/** @param {string} source */
function withoutComments(source) {
  return source
    .split('\n')
    .map(z => {
      const t = z.trim();
      return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('#') ? '' : z;
    })
    .join('\n');
}

/** @param {string} dir @param {string[]} out */
function collect(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(p, out);
    else if (/\.(ts|js)$/.test(entry.name)) out.push(p);
  }
  return out;
}

/** @type {string[]} */
const files = [];
for (const part of REQUEST_PATH) {
  const dir = path.join(ROOT, part);
  if (!fs.existsSync(dir)) {
    console.error(`RED — ${part} does not exist (any more). Renamed? Without this folder`);
    console.error('the search checks nothing and would still be green.');
    process.exit(1);
  }
  if (fs.statSync(dir).isDirectory()) collect(dir, files);
  else files.push(dir);
}

// Lower bound: if the file walk finds too little, the check would be silently green.
if (files.length < 20) {
  console.error(`RED — only ${files.length} files found in the request path.`);
  console.error('That is too few; the path is probably wrong.');
  process.exit(1);
}

/** @type {string[]} */
const hits = [];
for (const file of files) {
  const rel = path.relative(ROOT, file);
  const rows = withoutComments(fs.readFileSync(file, 'utf8')).split('\n');
  rows.forEach((z, i) => {
    if (PATTERN.test(z)) hits.push(`${rel}:${i + 1}  ${z.trim().slice(0, 90)}`);
  });
}

// The self-proof, and why it checks EVERY part individually
const migDir = path.join(ROOT, 'db/migrations');
const known = withoutComments(
  fs
    .readdirSync(migDir)
    .filter(f => f.endsWith('.sql'))
    .map(f => fs.readFileSync(path.join(migDir, f), 'utf8'))
    .join('\n'),
);

for (const part of [/\bCREATE\s+TABLE\b/i, /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/i, /\bALTER\s+TABLE\b/i]) {
  if (!part.test(known)) {
    console.error(`RED — the partial pattern ${part} finds nothing in db/.`);
    console.error('Then it is outdated, and an empty result above says nothing.');
    process.exit(1);
  }
}

if (hits.length) {
  console.error(`RED — schema statements in the request path (${hits.length}):`);
  for (const t of hits) console.error('  ' + t);
  console.error('');
  console.error('The schema belongs in db/migrations/, not in a route.');
  console.error('DDL in the request path costs a catalog access per request and spreads');
  console.error('the schema over the code base; a second version goes unnoticed');
  console.error('as long as it happens to want the same.');
  process.exit(1);
}

// ═══════════════════════════════════════════════════════════════════════════
// Rule 2 — every table and every index is created in EXACTLY ONE place
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Deliberately duplicated, with a reason. The list may only get SHORTER.
 * @type {Map<string, string>}
 */
const DUPLICATE_ALLOWED = new Map([]);

/** @type {string[]} */
const allSources = [];
for (const part of ['db', 'routes', 'src', 'jobs', 'clients', 'scripts']) {
  const dir = path.join(ROOT, part);
  if (fs.existsSync(dir)) collectAll(dir, allSources);
}
if (fs.existsSync(path.join(ROOT, 'server.ts'))) allSources.push(path.join(ROOT, 'server.ts'));

/** @param {string} dir @param {string[]} out */
function collectAll(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) collectAll(p, out);
    // schema-snapshot.sql and base.sql are generated copies, not sources —
    // they name every table a second time, and deliberately so.
    else if (/\.(ts|js|sql)$/.test(entry.name) && !['schema-snapshot.sql', 'base.sql'].includes(entry.name))
      out.push(p);
  }
  return out;
}

if (allSources.length < 100) {
  console.error(`RED — only ${allSources.length} source files found; the path is wrong.`);
  process.exit(1);
}

/** @type {Map<string, string[]>} */
const created = new Map();
for (const file of allSources) {
  const rel = path.relative(ROOT, file);
  const text = withoutComments(fs.readFileSync(file, 'utf8'));
  const re = /CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX)(?:\s+IF\s+NOT\s+EXISTS)?\s+(\w+)/gi;
  for (const m of text.matchAll(re)) {
    // m[1] is possibly undefined under noUncheckedIndexedAccess —
    // the group is not optional in the pattern, but the type checker
    // does not know that. An empty name silently falls through here instead of throwing.
    const name = (m[1] || '').toLowerCase();
    if (!name) continue;
    const where = created.get(name) || [];
    if (!where.includes(rel)) where.push(rel);
    created.set(name, where);
  }
}

// Self-proof: a known table MUST be found. Otherwise the
// pattern is outdated and "nothing duplicated" means nothing.
if (!created.has('price_alerts')) {
  console.error('RED — price_alerts is not found created anywhere. The pattern is outdated;');
  console.error('an empty result below would then be worthless.');
  process.exit(1);
}

/** @type {string[]} */
const multiple = [];
for (const [name, storages] of created) {
  if (storages.length < 2) continue;
  if (DUPLICATE_ALLOWED.has(name)) continue;
  multiple.push(`${name}  —  ${storages.join(', ')}`);
}

if (multiple.length) {
  console.error(`RED — created more than once (${multiple.length}):`);
  for (const t of multiple) console.error('  ' + t);
  console.error('');
  console.error('A table belongs in ONE place. Two versions go unnoticed as long as');
  console.error('they want the same, and CREATE TABLE IF NOT EXISTS does not report a');
  console.error('difference, it simply does nothing.');
  console.error('If the duplicate cannot be avoided, it goes with a reason into');
  console.error('DUPLICATE_ALLOWED in this file.');
  process.exit(1);
}

console.log(
  `GREEN — ${files.length} files in the request path without schema statements, ` +
    `${created.size} tables/indexes each created exactly once`,
);
