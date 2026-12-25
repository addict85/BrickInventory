#!/usr/bin/env node
'use strict';
/**
 * Licenses of what the web app ships: every production package of package-lock.json, read from its
 * package.json in node_modules, plus the browser files copied from devDependencies (public/vendor). The
 * app is AGPL-3.0-or-later, so each license must be on the positive list in licenses.json; anything else,
 * or a package without a license, fails. A platform package not installed here (sharp for another CPU)
 * falls back to the lockfile's field, so every image the release builds is covered.
 *
 * Call: node scripts/checks/check-licenses.js [--write <file>] [root]
 */
const fs = require('node:fs');
const path = require('node:path');

/**
 * @typedef {{ name: string, folder: string, licenseFile: string, license: string, package?: string, version?: string, homepage?: string }} Vendored
 * @typedef {{ allowed: string[], overrides: Record<string, { license: string, why: string }>, vendored: Vendored[] }} Policy
 */
/** @type {Policy} */
const POLICY = require('./licenses.json');

/** @typedef {{ name: string, version: string, license: string, source: 'npm' | 'vendor', homepage?: string | undefined }} Entry */

/** @param {string} file */
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

/** @param {unknown} raw  the `license` field, or the legacy `licenses` array */
function licenseOf(raw) {
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw))
    return raw
      .map(l => (typeof l === 'string' ? l : l?.type))
      .filter(Boolean)
      .join(' OR ');
  if (raw && typeof raw === 'object' && 'type' in raw) return String(raw.type);
  return '';
}

/**
 * Whether an SPDX expression is acceptable: one allowed branch of an OR, every part of an AND. An
 * exception (`WITH`) only widens a license, so its base decides. Parentheses are resolved first.
 * @param {string} expression @param {string[]} allowed
 * @returns {boolean}
 */
function acceptable(expression, allowed) {
  const expr = expression.trim();
  if (!expr) return false;
  // Innermost parentheses first; the result stands in as a known-good or known-bad token.
  const inner = /\(([^()]*)\)/.exec(expr);
  if (inner) {
    const token = acceptable(inner[1] ?? '', allowed) ? '__OK__' : '__NO__';
    return acceptable(expr.replace(inner[0], token), allowed);
  }
  const or = expr.split(/\s+OR\s+/);
  if (or.length > 1) return or.some(b => acceptable(b, allowed));
  const and = expr.split(/\s+AND\s+/);
  if (and.length > 1) return and.every(b => acceptable(b, allowed));
  const base = expr.split(/\s+WITH\s+/)[0]?.trim() ?? '';
  if (base === '__OK__') return true;
  if (base === '__NO__') return false;
  return allowed.includes(base.replace(/\+$/, '-or-later'));
}

/**
 * One production package: its package.json in node_modules, else the lockfile entry.
 * @param {string} root @param {string} where @param {Record<string, any>} meta @returns {Entry}
 */
function npmEntry(root, where, meta, policy = POLICY) {
  const installed = path.join(root, where, 'package.json');
  const pkg = fs.existsSync(installed) ? readJson(installed) : null;
  const name = pkg?.name ?? where.slice(where.lastIndexOf('node_modules/') + 'node_modules/'.length);
  const version = pkg?.version ?? meta.version ?? '?';
  const override = policy.overrides[`${name}@${version}`];
  const license = override?.license ?? licenseOf(pkg ? (pkg.license ?? pkg.licenses) : meta.license);
  return { name, version, license, source: 'npm', homepage: pkg?.homepage };
}

/**
 * A browser file copied from a devDependency or checked in (public/vendor).
 * @param {string} root @param {Vendored} v @returns {Entry}
 */
function vendorEntry(root, v) {
  const pkg = v.package ? path.join(root, 'node_modules', v.package, 'package.json') : null;
  const version = pkg && fs.existsSync(pkg) ? readJson(pkg).version : (v.version ?? '');
  return { name: v.name, version, license: v.license, source: 'vendor', homepage: v.homepage };
}

/**
 * The shipped packages with their license, and what is wrong with them.
 * @param {string} root @param {Policy} [policy] @returns {{ entries: Entry[], problems: string[] }}
 */
function collect(root, policy = POLICY) {
  const lock = readJson(path.join(root, 'package-lock.json'));
  const shipped = Object.entries(lock.packages ?? {}).filter(([where, meta]) => where && !meta.dev && !meta.link);
  const entries = shipped.map(([where, meta]) => npmEntry(root, where, meta, policy));
  const problems = entries
    .filter(e => !acceptable(e.license, policy.allowed))
    .map(
      e =>
        `${e.name}@${e.version}: ${e.license ? `${e.license} is not on the list` : 'no license field (add an override after reading its LICENSE)'}`,
    );
  for (const v of policy.vendored) {
    if (!fs.existsSync(path.join(root, v.folder, v.licenseFile)))
      problems.push(`${v.folder}: ${v.licenseFile} is missing next to the shipped files`);
    const e = vendorEntry(root, v);
    if (!acceptable(e.license, policy.allowed)) problems.push(`${v.folder}: ${e.license} is not on the list`);
    entries.push(e);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return { entries, problems };
}

module.exports = { acceptable, collect, licenseOf };

if (require.main === module) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--write');
  const target = at >= 0 ? args.splice(at, 2)[1] : null;
  const root = path.resolve(args[0] ?? path.join(__dirname, '..', '..'));
  const { entries, problems } = collect(root);
  if (target) fs.writeFileSync(target, `${JSON.stringify(entries, null, 1)}\n`);
  if (problems.length) {
    for (const p of problems) console.error(`[licenses] ${p}`);
    console.error(`[licenses] ${problems.length} package(s) not compatible with AGPL-3.0-or-later or unknown.`);
    process.exit(1);
  }
  console.log(`[licenses] ${entries.length} shipped packages, all on the list.`);
}
