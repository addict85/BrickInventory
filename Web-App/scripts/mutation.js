#!/usr/bin/env node
'use strict';
/**
 * `npm run mutation`: Stryker, with a fresh copy of the template database for every test file as in
 * `npm test` (test/helpers/own-db.js). Stryker starts the files itself, so in one shared database they
 * would meet each other's rows and settings, and a mutant could seem killed by the file before.
 *
 * `--shard <n>/<of>` takes one part of the source files, about equally many lines each: a mutant costs the
 * seconds of every test file that reaches it, so all of them together do not fit into one CI job.
 */
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { createTemplate, cleanUp } = require('./test-run-db');

const ROOT = path.resolve(__dirname, '..');

/** The files of one part: the largest first, each to the part that has the fewest lines so far.
 * @param {string} shard */
function filesOf(shard) {
  const [n = 0, of = 0] = shard.split('/').map(Number);
  if (!(n >= 1 && n <= of)) throw new Error(`--shard ${shard}: expected <n>/<of>`);
  const { mutate } = JSON.parse(fs.readFileSync(path.join(ROOT, 'stryker.config.json'), 'utf8'));
  const lines = (/** @type {string} */ f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').length;
  const files = fs
    .globSync(mutate, { cwd: ROOT })
    .map(f => ({ f: f.split(path.sep).join('/'), size: lines(f) }))
    .sort((a, b) => b.size - a.size || (a.f < b.f ? -1 : 1));
  const parts = Array.from({ length: of }, () => ({ size: 0, files: /** @type {string[]} */ ([]) }));
  for (const { f, size } of files) {
    const least = parts.reduce((a, b) => (b.size < a.size ? b : a));
    least.size += size;
    least.files.push(f);
  }
  return parts[n - 1]?.files ?? [];
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--shard');
  if (at >= 0) args.splice(at, 2, '--mutate', filesOf(args[at + 1] ?? '').join(','));
  const basis = process.env.TEST_DATABASE_URL;
  if (!basis) throw new Error('TEST_DATABASE_URL is missing: without a database most mutants would survive unseen');
  const { admin, template } = await createTemplate(basis);
  try {
    const { status } = spawnSync(path.join(ROOT, 'node_modules', '.bin', 'stryker'), ['run', ...args], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, TEST_DB_TEMPLATE: template, TEST_DB_BASIS: basis, TEST_DB_ONE_AT_A_TIME: '1' },
    });
    process.exitCode = status ?? 1;
  } finally {
    await cleanUp(admin, basis, template, true);
    await admin.end();
  }
}

main().catch(e => {
  console.error(`[mutation] ${e.message}`);
  process.exitCode = 1;
});
