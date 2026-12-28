#!/usr/bin/env node
'use strict';
/**
 * Generates the server's built-in list of app signing certificates from
 * Android-App/tools/release-certificate.sha256, the file the release run checks the bundle against: with a
 * hand copy a key rotation would lock the new app out of every server. `--check` only compares (npm run lint).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const SOURCE = path.join(ROOT, 'Android-App', 'tools', 'release-certificate.sha256');
const TARGET = path.join(ROOT, 'Web-App', 'src', 'infra', 'appCertificates.ts');

/** @param {string} source the file's text, one fingerprint per line, comments after # @returns {string} */
function output(source) {
  const list = source
    .split('\n')
    .map(line => (line.split('#')[0] ?? '').replace(/:/g, '').trim().toUpperCase())
    .filter(Boolean);
  const wrong = list.filter(v => !/^[0-9A-F]{64}$/.test(v));
  if (wrong.length || !list.length)
    throw new Error(
      `release-certificate.sha256: ${wrong.length ? `no SHA-256: ${wrong.join(', ')}` : 'no fingerprint'}`,
    );
  return `// GENERATED from Android-App/tools/release-certificate.sha256 by Web-App/scripts/generate/generate-app-certificates.js — do NOT edit by hand.

/** SHA-256 of the certificates the published app is signed with, hex in upper case. */
export const PUBLISHED_APP_CERTIFICATES: readonly string[] = [
${list.map(v => `  '${v}',`).join('\n')}
];
`;
}

/** The file as it is, or null when it was never generated. @param {string} file */
function existing(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return null;
    throw e;
  }
}

if (require.main === module) {
  // The Docker build context is the web app alone; its copy was checked in CI.
  if (!fs.existsSync(SOURCE)) {
    console.log('[app-certificates] skipped, no Android app in this checkout');
    process.exit(0);
  }
  const content = output(fs.readFileSync(SOURCE, 'utf8'));
  const current = existing(TARGET);
  if (current === content) console.log('[app-certificates] the built-in list matches the app release');
  else if (process.argv.includes('--check')) {
    console.error(
      '[app-certificates] outdated: src/infra/appCertificates.ts (node scripts/generate/generate-app-certificates.js)',
    );
    process.exit(1);
  } else {
    fs.writeFileSync(TARGET, content);
    console.log('[app-certificates] src/infra/appCertificates.ts');
  }
}

module.exports = { output };
