#!/usr/bin/env node
'use strict';

/**
 * `npm run contract`: the one command that regenerates everything derived from the API contract,
 * in the order of the chain (shared/README.md): zod in src/contract → docs/openapi-v2.json →
 * frontend-types/contract.d.ts and the Kotlin types in core-contract; the app's sources →
 * shared/app-interface.json. One entry, so no step can be forgotten; CI runs it and fails on a diff.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const APP_INTERFACE = path.join(ROOT, '..', 'Android-App', 'tools', 'contract', 'app-interface.js');

const CHECK = process.argv.includes('--check');
/** @type {string[]} */
const stale = [];

/** The file's text, or null when it does not exist: one read instead of exists-then-read. */
function current(/** @type {string} */ file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
}

/** Writes only a changed file, so that an unchanged run leaves the tree (and mtimes) alone;
 * with --check it only collects the deviation (tests, and a quick look without writing). */
function write(/** @type {string} */ file, /** @type {string} */ text) {
  if (current(file) === text) return;
  if (CHECK) {
    stale.push(path.relative(ROOT, file));
    return;
  }
  fs.writeFileSync(file, text);
  console.log(`written: ${path.relative(ROOT, file)}`);
}

function main() {
  // --check runs inside the parallel test suite: rebuilding dist/ there swapped modules under
  // files that were loading them. The check builds into its own folder; a real run keeps dist/.
  // Below node_modules so the built modules still resolve their packages.
  const cache = path.join(ROOT, 'node_modules', '.cache');
  if (CHECK) fs.mkdirSync(cache, { recursive: true });
  const out = CHECK ? fs.mkdtempSync(path.join(cache, 'contract-check-')) : path.join(ROOT, 'dist');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-ts.js'), '--outdir', out], {
    stdio: CHECK ? 'ignore' : 'inherit',
  });
  const { OUT_FILE_V2, asText } = require('./contract-openapi.js');
  const { openapi } = require(path.join(out, 'src', 'contract', 'openapi.js'));
  if (CHECK) process.on('exit', () => fs.rmSync(out, { recursive: true, force: true }));
  write(OUT_FILE_V2, asText(openapi()));
  const doc = JSON.parse(fs.readFileSync(OUT_FILE_V2, 'utf8'));
  const types = require('./contract-frontend-types.js');
  write(types.TARGET_FILE, types.formatted(types.create(doc)));
  const kotlin = require('./contract-kotlin-dtos.js');
  const want = kotlin.files(doc);
  if (CHECK) stale.push(...kotlin.stale(want).map(n => path.relative(ROOT, path.join(kotlin.SOURCE_ROOT, n))));
  else kotlin.write(want);
  // Without the Android tree (the Docker build context) the app side has nothing to read.
  if (fs.existsSync(APP_INTERFACE)) {
    const { TARGET, appInterface } = require(APP_INTERFACE);
    write(TARGET, `${JSON.stringify(appInterface(), null, 2)}\n`);
  }
}

if (require.main === module) {
  main();
  if (stale.length) {
    console.error(`outdated, run \`npm run contract\`:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
}
