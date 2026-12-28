#!/usr/bin/env node
'use strict';
/**
 * Runs the check scripts of one npm step side by side and reports each one's output in a fixed order, so
 * package.json names a group instead of a dozen chained commands. Exit code 1 if any check fails.
 * Call: node scripts/checks/run.js lint|deps
 */
const path = require('node:path');
const { spawn } = require('node:child_process');

const GROUPS = {
  lint: [
    'check-counter-checks.js',
    'check-test-names.js',
    'check-facade-width.js',
    'check-bundle-size.js',
    'check-security-doc.js',
    'check-locale-texts.js',
    'check-rules.js',
    'check-compat.js',
    'check-contrast.js',
    'check-system-frames.js',
    'check-renamed-variables.js',
    'check-licenses.js',
    'check-file-length.js',
    'check-comment-history.js',
    'check-names.js',
    '../generate/generate-app-certificates.js --check',
  ],
  deps: ['check-table-owners.js', 'check-unused.js'],
};

/** @param {string} script file and its arguments, separated by spaces @returns {Promise<{ script: string, code: number, output: string }>} */
function run(script) {
  return new Promise(resolve => {
    const [file = '', ...args] = script.split(' ');
    const child = spawn(process.execPath, [path.join(__dirname, file), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', d => (output += d));
    child.stderr.on('data', d => (output += d));
    child.on('close', code => resolve({ script, code: code ?? 1, output }));
  });
}

const group = /** @type {keyof typeof GROUPS} */ (process.argv[2] ?? '');
const scripts = GROUPS[group];
if (!scripts) {
  console.error(`usage: run.js ${Object.keys(GROUPS).join('|')}`);
  process.exit(2);
}
Promise.all(scripts.map(run)).then(results => {
  for (const r of results) process.stdout.write(r.output.endsWith('\n') || !r.output ? r.output : `${r.output}\n`);
  const failed = results.filter(r => r.code !== 0).map(r => r.script);
  if (failed.length) {
    console.error(`\n${failed.length} check(s) failed: ${failed.join(', ')}`);
    process.exit(1);
  }
});
