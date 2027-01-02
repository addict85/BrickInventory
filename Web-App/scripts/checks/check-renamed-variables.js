#!/usr/bin/env node
'use strict';
/**
 * The German variable names from before the English rename are kept in one list: `variables` of the entry
 * env-renamed-variables in compat.json. The server reads it; compose.yaml (`${NEW:-${OLD...}}`) and the
 * operator scripts (`setting NEW OLD`, `${NEW:-${OLD...}}`) carry the pairs by hand, so this check holds
 * them to the list both ways: every pair found there is listed for that place, and every listed pair is found.
 * A container sees only what compose.yaml hands it, so each of these variables compose interpolates at all needs
 * its old name there: read by the server alone, the old line in .env would count as nothing, without a word.
 *
 * Call: node scripts/checks/check-renamed-variables.js [root]
 */
const fs = require('node:fs');
const path = require('node:path');

/** `${A:-${B` where B is a default taken from another setting (or Compose's own), not an old name. */
const NOT_RENAMES = new Set([
  'TRUST_PROXY>PROXY_IP',
  'DATA_KEY_SECRET_FILE>SECRETS_DIR',
  'BRICK_NETWORK_NAME>COMPOSE_PROJECT_NAME',
]);
const FALLBACK = /\$\{([A-Z][A-Z0-9_]*):-\$\{([A-Z][A-Z0-9_]*)/g;
const SETTING = /\bsetting ([A-Z][A-Z0-9_]*) ([A-Z][A-Z0-9_]*)\b/g;

/** @param {string} text @param {RegExp[]} patterns @returns {Set<string>} pairs as NEW>OLD, comments skipped */
function pairsIn(text, patterns) {
  const found = new Set();
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('#')) continue;
    for (const p of patterns) for (const m of line.matchAll(p)) found.add(`${m[1]}>${m[2]}`);
  }
  for (const n of NOT_RENAMES) found.delete(n);
  return found;
}

/** @param {string} root @returns {string[]} findings */
function check(root) {
  const compat = JSON.parse(fs.readFileSync(path.join(root, 'compat.json'), 'utf8'));
  const entry = compat.entries.find((/** @type {{ id: string }} */ e) => e.id === 'env-renamed-variables');
  if (!entry?.variables) return ['compat.json: env-renamed-variables has no `variables`'];
  /** @type {Record<string, { old: string, read: string[] }>} */
  const variables = entry.variables;
  /** @param {string} place */
  const listed = place =>
    new Set(
      Object.entries(variables)
        .filter(([, v]) => v.read.includes(place))
        .map(([name, v]) => `${name}>${v.old}`),
    );
  const findings = [];
  for (const [name, v] of Object.entries(variables))
    for (const place of v.read)
      if (!['server', 'compose', 'scripts'].includes(place)) findings.push(`compat.json: ${name} read by ${place}?`);

  const composeFiles = fs.readdirSync(root).filter(f => /^compose(\..+)?\.yaml$/.test(f));
  const ops = path.join(root, 'scripts', 'ops');
  const scriptFiles = fs.readdirSync(ops).filter(f => f.endsWith('.sh'));
  /** @type {[string, string[], RegExp[]][]} */
  const places = [
    ['compose', composeFiles.map(f => path.join(root, f)), [FALLBACK]],
    ['scripts', scriptFiles.map(f => path.join(ops, f)), [FALLBACK, SETTING]],
  ];
  for (const [place, files, patterns] of places) findings.push(...compare(root, place, listed(place), files, patterns));
  for (const file of composeFiles) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const [name, v] of Object.entries(variables))
      if (!v.read.includes('compose') && new RegExp(`^[^#]*\\$\\{${name}\\b`, 'm').test(text))
        findings.push(`${file}: ${name} without its old name ${v.old}`);
  }
  return findings;
}

/** Both ways for one place. @param {string} root @param {string} place @param {Set<string>} want
 * @param {string[]} files @param {RegExp[]} patterns @returns {string[]} */
function compare(root, place, want, files, patterns) {
  const findings = [];
  const seen = new Set();
  for (const file of files)
    for (const pair of pairsIn(fs.readFileSync(file, 'utf8'), patterns)) {
      seen.add(pair);
      if (!want.has(pair))
        findings.push(
          `${path.relative(root, file)}: ${pair.replaceAll('>', ' falls back to ')}, not listed for ${place}`,
        );
    }
  for (const pair of want)
    if (!seen.has(pair))
      findings.push(`compat.json: ${pair.replaceAll('>', ' → ')} listed for ${place}, used nowhere there`);
  return findings;
}

if (require.main === module) {
  const findings = check(path.resolve(process.argv[2] ?? path.join(__dirname, '..', '..')));
  if (findings.length) {
    console.error(`[renamed-variables] ${findings.length} mismatch(es):\n  ${findings.join('\n  ')}`);
    process.exit(1);
  }
  console.log('[renamed-variables] compose.yaml and scripts/ops agree with compat.json');
}

module.exports = { check };
