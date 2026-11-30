#!/usr/bin/env node
'use strict';
/**
 * noImplicitAny — staggered, with a list that may only get shorter.
 */

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/**
 * Files that do NOT pass `noImplicitAny` yet.
 */
// The type is here since the list is EMPTY: `new Set([])` otherwise yields
// Set<never>, and this script fails its own check. Exactly the
// kind of place it reported everywhere else.
/** @type {Set<string>} */
const OPEN = new Set([]);

/** Run tsc with noImplicitAny and collect the messages per file. */
function messagesPerFile() {
  let output = '';
  try {
    execFileSync(
      process.execPath,
      [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '--noImplicitAny'],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (e) {
    // execFileSync attaches stdout/stderr to the thrown error — exactly what
    // we need here, because tsc reports its findings via the output and
    // exits with an error code in doing so. The cast names that; an
    // `unknown` could not be read otherwise, and an `any` on the
    // catch parameter would be the door again that this switch closes.
    const p = /** @type {{ stdout?: unknown, stderr?: unknown }} */ (e);
    output = String(p.stdout || '') + String(p.stderr || '');
  }
  const perFile = new Map();
  for (const row of output.split('\n')) {
    const m = row.match(/^([^(]+)\(\d+,\d+\): error TS\d+/);
    if (!m) continue;
    const file = (m[1] ?? '').replace(/\\/g, '/');
    if (!perFile.has(file)) perFile.set(file, []);
    perFile.get(file).push(row);
  }
  return perFile;
}

/**
 * Is `noImplicitAny` in tsconfig.json really set to true?
 *
 * Read as TEXT and not via require(): tsconfig.json carries comments
 * (JSONC), JSON.parse fails on them. A pattern is enough here — what is checked is
 * a single, unambiguous line, not the structure of the file.
 */
function isSwitchOn() {
  const raw = require('node:fs').readFileSync(path.join(ROOT, 'tsconfig.json'), 'utf8');
  const m = raw.match(/"noImplicitAny"\s*:\s*(true|false)/);
  if (!m) return { an: false, reason: 'The entry "noImplicitAny" is missing in tsconfig.json.' };
  if (m[1] !== 'true') return { an: false, reason: 'tsconfig.json has "noImplicitAny": false.' };
  return { an: true, reason: '' };
}

function main() {
  const flag = isSwitchOn();
  if (!flag.an) {
    console.error('\n❌ ' + flag.reason + '\n');
    console.error('Switching it off again would make `tsc` GREENER; that is why this');
    console.error('check lives here and not in the compiler.');
    process.exit(1);
  }

  const perFile = messagesPerFile();

  const fresh = [...perFile.keys()].filter(d => !OPEN.has(d)).sort();
  const orphaned = [...OPEN].filter(d => !perFile.has(d)).sort();

  if (fresh.length) {
    console.error('\n❌ noImplicitAny: messages from files that should be clean:\n');
    for (const d of fresh) {
      for (const z of perFile.get(d).slice(0, 5)) console.error('   ' + z);
      const rest = perFile.get(d).length - 5;
      if (rest > 0) console.error(`   … and ${rest} more in ${d}`);
    }
    console.error('\nEither add the types or, if the file really is not due yet,');
    console.error('list it deliberately in OPEN (scripts/check-noimplicitany.js).');
  }

  if (orphaned.length) {
    console.error('\n❌ Orphaned entries in OPEN; these files are clean (or gone):\n');
    for (const d of orphaned) console.error('   ' + d);
    console.error('\nPlease remove them from the list. An exception list that does not');
    console.error('shrink along loses the purpose it exists for.');
  }

  const openMessages = [...perFile.entries()].filter(([d]) => OPEN.has(d)).reduce((n, [, z]) => n + z.length, 0);

  if (fresh.length || orphaned.length) process.exit(1);

  if (OPEN.size === 0) {
    console.log('✅ noImplicitAny: on in tsconfig.json, exception list empty; the whole tree is clean.');
    return;
  }
  console.log(
    `✅ noImplicitAny: all files except the ${OPEN.size} known ones are clean ` +
      `(${openMessages} messages still open there).`,
  );
}

main();
