#!/usr/bin/env node
'use strict';

/**
 * Fails when the UI reads a field the contract marks deprecated (API version 3 drops it). tsc shows
 * `@deprecated` only as an editor hint, so this type-checks a copy of the UI against a contract.d.ts
 * without those fields, where a read is an error (on a shape with an open rest it reads as unknown).
 * Part of `npm run typecheck:frontend`.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const PROJECT = 'tsconfig.frontend.json';

/** contract.d.ts without deprecated properties. @param {string} text */
const withoutDeprecated = text => text.replace(/^\s*\/\*\* @deprecated [^\n]*\*\/\n[^\n]*\n/gm, '');

/** tsc's messages for [root] with the stripped contract; empty when the UI reads no deprecated field.
 * @param {string} [root] @returns {string[]} */
function deprecatedReads(root = ROOT) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deprecated-'));
  try {
    for (const d of ['public', 'frontend-types'])
      fs.cpSync(path.join(root, d), path.join(dir, d), {
        recursive: true,
        filter: f => fs.statSync(f).isDirectory() || /\.(js|ts)$/.test(f),
      });
    fs.copyFileSync(path.join(root, PROJECT), path.join(dir, PROJECT));
    const contract = path.join(dir, 'frontend-types', 'contract.d.ts');
    fs.writeFileSync(contract, withoutDeprecated(fs.readFileSync(contract, 'utf8')));
    const r = spawnSync(process.execPath, [TSC, '-p', PROJECT], { cwd: dir, encoding: 'utf8' });
    if (r.status === 0) return [];
    const lines = `${r.stdout}${r.stderr}`.split('\n').filter(l => /error TS/.test(l));
    return lines.length ? lines : [`tsc exit ${r.status}: ${r.stdout}${r.stderr}`];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { deprecatedReads, withoutDeprecated };

if (require.main === module) {
  const found = deprecatedReads();
  for (const m of found) console.error(m);
  if (found.length) {
    console.error(`${found.length} read(s) of deprecated contract fields; read the field the @deprecated note names.`);
    process.exit(1);
  }
}
