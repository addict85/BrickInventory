#!/usr/bin/env node
/**
 * `global_settings` is touched via src/settings/settings.ts, not directly.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/** Permanently allowed, with a reason. */
const ALLOWED = new Map([
  ['db/schemaStart.ts', 'creates the table and migrates it'],
  ['db/rows.ts', 'generated row types of all tables, no access'],
  ['jobs/csvImportWorker.ts', 'own process with its own pool, without the server database access'],
  ['src/settings/settings.ts', 'DIE zentrale Stelle'],
  ['src/settings/repository/values.ts', 'the SQL behind settings.ts, called only there'],
]);

/**
 * The remaining stock. These numbers may only DECREASE.
 * Whoever clears a file removes its line.
 */
const OPEN = new Map([]);

function files() {
  const out = [];
  /** @param {string} d */
  const run = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) run(p);
      else if (e.name.endsWith('.ts')) out.push(path.relative(ROOT, p).split(path.sep).join('/'));
    }
  };
  for (const d of ['routes', 'src', 'jobs', 'db', 'startup']) {
    const abs = path.join(ROOT, d);
    if (fs.existsSync(abs)) run(abs);
  }
  const server = path.join(ROOT, 'server.ts');
  if (fs.existsSync(server)) out.push('server.ts');
  return out;
}

const found = new Map();
for (const rel of files()) {
  if (ALLOWED.has(rel)) continue;
  const s = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const n = (s.match(/global_settings/g) || []).length;
  if (n) found.set(rel, n);
}

const error = [];
for (const [file, n] of found) {
  const allowed = OPEN.get(file);
  if (allowed === undefined) {
    error.push(
      `NEW: ${file} (${n}x). global_settings goes through src/settings/settings.ts ` +
        `(getGlobalSetting() / setGlobalSetting()). Only then is updated_at uniform ` +
        `and a later rebuild of the table ONE change instead of twenty.`,
    );
  } else if (n > allowed) {
    error.push(`MORE: ${file} has ${n} instead of ${allowed}. The list may only get shorter.`);
  }
}
// A line nobody needs any more is a permission nobody checks.
for (const [file, n] of OPEN) {
  const actual = found.get(file) ?? 0;
  if (actual === 0) error.push(`ERLEDIGT: ${file} — Zeile aus OFFEN streichen.`);
  else if (actual < n) error.push(`GESUNKEN: ${file} hat ${actual} statt ${n} — Zahl in OFFEN nachziehen.`);
}

if (error.length) {
  console.error('❌ global_settings:\n  ' + error.join('\n  '));
  process.exit(1);
}
const sum = [...found.values()].reduce((a, b) => a + b, 0);
console.log(`✅ global_settings: ${found.size} files / ${sum} places open, none new.`);
