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

/** Writes only a changed file, so that an unchanged run leaves the tree (and mtimes) alone. */
function write(/** @type {string} */ file, /** @type {string} */ text) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.writeFileSync(file, text);
  console.log(`written: ${path.relative(ROOT, file)}`);
}

function main() {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-ts.js'), '--outdir', path.join(ROOT, 'dist')], {
    stdio: 'inherit',
  });
  const { OUT_FILE_V2, asText } = require('./contract-openapi.js');
  const { openapi } = require(path.join(ROOT, 'dist', 'src', 'contract', 'openapi.js'));
  write(OUT_FILE_V2, asText(openapi()));
  const doc = JSON.parse(fs.readFileSync(OUT_FILE_V2, 'utf8'));
  const types = require('./contract-frontend-types.js');
  write(types.TARGET_FILE, types.formatted(types.create(doc)));
  const kotlin = require('./contract-kotlin-dtos.js');
  kotlin.write(kotlin.files(doc));
  // Without the Android tree (the Docker build context) the app side has nothing to read.
  if (fs.existsSync(APP_INTERFACE)) {
    const { TARGET, appInterface } = require(APP_INTERFACE);
    write(TARGET, `${JSON.stringify(appInterface(), null, 2)}\n`);
  }
}

if (require.main === module) main();
