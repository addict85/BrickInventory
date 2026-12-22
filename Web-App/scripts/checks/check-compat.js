#!/usr/bin/env node
'use strict';
/**
 * Fallbacks for earlier versions end: every one is an entry in compat.json with `removeAfter`, and
 * this check fails once package.json's version reaches it, or once the day `promisedUntil` has come. Without a due version a fallback stays
 * forever, because nobody knows whether an installation still needs it.
 *
 * Call: node scripts/checks/check-compat.js [root]
 */
const fs = require('node:fs');
const path = require('node:path');

/** Folders and files holding fallbacks; tests and generated output are not searched. */
const SEARCHED = [
  'server.ts',
  'src',
  'routes',
  'startup',
  'jobs',
  'db',
  'clients',
  'scripts',
  'public/js',
  'compose.yaml',
];
const MARKER = /compat: ([a-z0-9-]+)/g;
const SKIP = new Set(['node_modules', 'dist', 'migrations', 'chunks', 'app.bundle.js', 'share.bundle.js']);

/** @param {string} v @returns {number[] | null} major, minor, patch; a pre-release counts as its release */
function semver(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** @param {number[]} a @param {number[]} b */
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
}

/** @param {string} root @param {string} rel @param {Map<string, string[]>} found */
function collect(root, rel, found) {
  const full = path.join(root, rel);
  // No stat before the read (CodeQL js/file-system-race): a folder lists, anything else is read, and
  // a path that vanished in between is skipped.
  /** @type {string} */
  let text;
  try {
    for (const name of fs.readdirSync(full)) if (!SKIP.has(name)) collect(root, path.join(rel, name), found);
    return;
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === 'ENOENT') return;
    if (code !== 'ENOTDIR') throw e;
  }
  if (rel === path.join('scripts', 'checks', 'check-compat.js')) return;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return;
    throw e;
  }
  for (const m of text.matchAll(MARKER)) {
    const id = /** @type {string} */ (m[1]);
    found.set(id, [...(found.get(id) ?? []), rel]);
  }
}

/**
 * A date promised to operators (UPGRADE.md#ausweichnamen) ends the fallback even if no release reaches
 * removeAfter by then: the promise was the date, not the version.
 * @param {{ id: string, promisedUntil?: string }} e @param {string} today @returns {string[]}
 */
function promiseEnded(e, today) {
  if (e.promisedUntil === undefined) return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.promisedUntil))
    return [`compat.json: ${e.id} promisedUntil ${e.promisedUntil} is no date (YYYY-MM-DD)`];
  return today >= e.promisedUntil
    ? [`compat.json: ${e.id} was promised until ${e.promisedUntil}; remove the fallback`]
    : [];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Every fallback names the day it goes (`sunset`), so an operator and an old client know it in advance;
 * a route kept for old clients sends it as the Sunset header (src/contract/legacy.ts).
 * @param {{ id: string, promisedUntil?: string, sunset?: string, since?: string }} e @param {string} today
 * @returns {string[]}
 */
function sunsetProblems(e, today) {
  if (!e.sunset || !DAY.test(e.sunset)) return [`compat.json: ${e.id} needs a sunset date (YYYY-MM-DD)`];
  const out = [];
  if (e.promisedUntil && DAY.test(e.promisedUntil) && e.sunset < e.promisedUntil)
    out.push(`compat.json: ${e.id} sunset ${e.sunset} is before promisedUntil ${e.promisedUntil}`);
  if (e.since !== undefined && (!DAY.test(e.since) || e.since > e.sunset))
    out.push(`compat.json: ${e.id} since ${e.since} is no date before its sunset`);
  if (today >= e.sunset) out.push(`compat.json: ${e.id} reached its sunset ${e.sunset}; remove the fallback`);
  return out;
}

/**
 * @param {{ id: string, removeAfter: string }} e
 * @param {NonNullable<ReturnType<typeof semver>>} current
 * @param {string} version
 * @returns {string[]}
 */
function dueProblems(e, current, version) {
  const due = semver(e.removeAfter);
  if (!due) return [`compat.json: ${e.id} removeAfter ${e.removeAfter} is no semantic version`];
  if (compare(current, due) >= 0)
    return [`compat.json: ${e.id} was due with ${e.removeAfter} (now ${version}); remove the fallback`];
  return [];
}

/** @param {string} root @param {string} [today] YYYY-MM-DD, for the promised end dates @returns {string[]} findings */
function check(root, today = new Date().toISOString().slice(0, 10)) {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  /** @type {{ entries: { id: string, removeAfter: string, promisedUntil?: string, sunset?: string, since?: string, why: string }[] }} */
  const registry = JSON.parse(fs.readFileSync(path.join(root, 'compat.json'), 'utf8'));
  const findings = [];
  const current = semver(version);
  if (!current) return [`package.json: version ${version} is no semantic version`];
  /** @type {Map<string, string[]>} */
  const found = new Map();
  for (const rel of SEARCHED) collect(root, rel, found);
  const ids = new Set();
  for (const e of registry.entries) {
    if (ids.has(e.id)) findings.push(`compat.json: ${e.id} is listed twice`);
    ids.add(e.id);
    findings.push(...dueProblems(e, current, version), ...promiseEnded(e, today), ...sunsetProblems(e, today));
    if (!e.why?.trim()) findings.push(`compat.json: ${e.id} says no why`);
    if (!found.has(e.id)) findings.push(`compat.json: ${e.id} has no \`compat: ${e.id}\` marker in the code`);
  }
  for (const [id, files] of found)
    if (!ids.has(id)) findings.push(`${files[0]}: marker compat: ${id} has no entry in compat.json`);
  return findings;
}

if (require.main === module) {
  const findings = check(path.resolve(process.argv[2] ?? path.join(__dirname, '..', '..')));
  if (findings.length) {
    process.stderr.write(`${findings.join('\n')}\n`);
    process.exit(1);
  }
  console.log('[compat] every fallback has an entry and is not yet due');
}

module.exports = { check, semver, compare };
