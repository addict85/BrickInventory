#!/usr/bin/env node
'use strict';
/**
 * Every place that leaves row security is on an allowlist: asSystem(), inSystemContext() and inSystemFrame()
 * run their query as a system role (docs/SECURITY-DESIGN.md, “Two system roles”): in the web process the one that
 * reaches accounts only through the owner's functions, in the jobs service the one with `system_jobs`. A new
 * one is a decision about who may read every account, so it must be named in scripts/checks/system-frames.json,
 * and a name whose call is gone must leave it.
 *
 * Call: node scripts/checks/check-system-frames.js [root]
 */
const fs = require('node:fs');
const path = require('node:path');

const SEARCHED = ['server.ts', 'src', 'routes', 'startup', 'jobs', 'db', 'clients'];
/** Where the frames are defined, not used. */
const DEFINING = new Set(['src/infra/area.ts', 'src/infra/accountContext.ts']);
const CALL = /\b(asSystem|inSystemContext|inSystemFrame)\(/g;
/** Which argument names the site: the bound function, or the reason of an inline frame. */
const NAMING_ARGUMENT = { asSystem: 2, inSystemContext: 0, inSystemFrame: 1 };

/** Index of the character that closes the string literal opened at `i`. @param {string} text @param {number} i */
function stringEnd(text, i) {
  const quote = text[i];
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === quote) return j;
  }
  return text.length;
}

const OPENING = new Set(['(', '[', '{']);
const CLOSING = new Set([')', ']', '}']);

/** The top-level arguments of the call whose `(` stands at `open`, as source text. @param {string} text @param {number} open */
function argumentsAt(text, open) {
  const args = [];
  let depth = 0,
    start = open + 1;
  for (let i = open; i < text.length; i++) {
    const c = text[i] ?? '';
    if (c === "'" || c === '"' || c === '`') i = stringEnd(text, i);
    else if (OPENING.has(c)) depth++;
    else if (CLOSING.has(c) && --depth === 0) return [...args, text.slice(start, i).trim()];
    else if (c === ',' && depth === 1) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return args;
}

/** @param {string} source @returns {string[]} the name of every system frame in the file */
function sitesIn(source) {
  const names = [];
  for (const m of source.matchAll(CALL)) {
    const before = source.slice(Math.max(0, (m.index ?? 0) - 9), m.index);
    if (/function\s*$/.test(before)) continue;
    const kind = /** @type {keyof typeof NAMING_ARGUMENT} */ (m[1]);
    const args = argumentsAt(source, (m.index ?? 0) + m[0].length - 1);
    const named = (args[NAMING_ARGUMENT[kind]] ?? '').replace(/^(['"`])(.*)\1$/s, '$2');
    names.push(`${kind}: ${named.replace(/\s+/g, ' ')}`);
  }
  return names;
}

/** @param {string} root @param {string} rel @param {Map<string, string[]>} found */
function collect(root, rel, found) {
  const full = path.join(root, rel);
  let entries;
  try {
    entries = fs.readdirSync(full);
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === 'ENOENT') return;
    if (code !== 'ENOTDIR') throw e;
    if (!rel.endsWith('.ts') || DEFINING.has(rel.split(path.sep).join('/'))) return;
    const sites = sitesIn(fs.readFileSync(full, 'utf8'));
    if (sites.length) found.set(rel.split(path.sep).join('/'), sites);
    return;
  }
  for (const name of entries)
    if (name !== 'node_modules' && name !== 'dist') collect(root, path.join(rel, name), found);
}

/** @param {string} root @returns {string[]} findings */
function check(root) {
  /** @type {{ files: Record<string, { why: string, sites: string[] }> }} */
  const allowed = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'checks', 'system-frames.json'), 'utf8'));
  /** @type {Map<string, string[]>} */
  const found = new Map();
  for (const rel of SEARCHED) collect(root, rel, found);
  const findings = [];
  for (const [file, sites] of found)
    for (const s of surplus(sites, allowed.files[file]?.sites ?? []))
      findings.push(`${file}: ${s} leaves row security without an entry in system-frames.json`);
  for (const [file, entry] of Object.entries(allowed.files)) {
    if (!entry.why?.trim()) findings.push(`system-frames.json: ${file} says no why`);
    for (const s of surplus(entry.sites, found.get(file) ?? []))
      findings.push(`system-frames.json: ${file} lists ${s}, which is no longer called; remove it`);
  }
  return findings;
}

/** The sites `have` holds more often than `against`. @param {string[]} have @param {string[]} against */
function surplus(have, against) {
  /** @param {string[]} list @returns {Map<string, number>} */
  const counted = list => list.reduce((m, s) => m.set(s, (m.get(s) ?? 0) + 1), new Map());
  const limit = counted(against);
  return [...counted(have)].filter(([s, n]) => n > (limit.get(s) ?? 0)).map(([s]) => s);
}

if (require.main === module) {
  const findings = check(process.argv[2] ?? path.join(__dirname, '..', '..'));
  for (const f of findings) console.error(`[system-frames] ${f}`);
  if (findings.length) process.exit(1);
  console.log('[system-frames] every system frame is on the allowlist');
}

module.exports = { check, sitesIn };
