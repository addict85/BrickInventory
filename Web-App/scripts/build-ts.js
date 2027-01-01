#!/usr/bin/env node
'use strict';

/**
 * Transpiles all .ts files to .js — per file, NO bundle, so that the
 * CommonJS module boundaries stay. For `npm run build` and the Docker build;
 * public/ stays plain JavaScript.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
// A folder missing here is missing in dist/, and every import of it runs into nothing at startup.
const SRC_DIRS = ['db', 'src', 'routes', 'jobs', 'clients', 'startup'];
/**
 * Version for the npx fallback.
 *
 * What counts is the devDependency in package.json — it is used as soon as
 * `npm ci` has run. This value only applies when someone calls the script without
 * installation, and should therefore match package.json
 * (keep both in step).
 */
const ESBUILD_VERSION = '0.28.2';

const outdirArg = process.argv.indexOf('--outdir');
// `--outdir` without a value after it is an operating error and now yields null
// instead of a crash in path.resolve().
const targetArg = outdirArg !== -1 ? process.argv[outdirArg + 1] : undefined;
const OUTDIR = targetArg ? path.resolve(targetArg) : null;

/** @param {string} dir @param {string[]} out */
function walkTs(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // node_modules or similar does not exist in SRC_DIRS, but better safe than sorry
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      walkTs(abs, out);
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(abs);
    }
  }
}

function collectTsFiles() {
  const files = [];
  const server = path.join(ROOT, 'server.ts');
  if (fs.existsSync(server)) files.push(server);
  for (const dir of SRC_DIRS) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    // recursively, so that subfolders like routes/api/ are included
    walkTs(abs, files);
  }
  return files;
}

/** Path to the esbuild program: local from node_modules/.bin, because npx costs startup time
 * per call; npx only without installation. */
function esbuildCmd() {
  const local = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  if (fs.existsSync(local)) return { cmd: local, prefix: [] };
  return { cmd: 'npx', prefix: ['--yes', `esbuild@${ESBUILD_VERSION}`] };
}

const files = collectTsFiles();
if (!files.length) {
  console.error('[build-ts] No .ts files found.');
  process.exit(1);
}

const { cmd, prefix } = esbuildCmd();
const via = cmd === 'npx' ? `npx esbuild@${ESBUILD_VERSION}` : 'local esbuild';
console.log(`[build-ts] Transpiling ${files.length} file(s) with ${via}${OUTDIR ? ` → ${OUTDIR}` : ' (in-place)'}`);

// ONE esbuild call for all files: every process start costs, on weak
// hardware enough for the tests' time limit. --outbase keeps the folders,
// without --bundle every file stays a module of its own.
const outDir = OUTDIR || ROOT;
fs.mkdirSync(outDir, { recursive: true });
execFileSync(
  cmd,
  [
    ...prefix,
    ...files,
    '--format=cjs',
    '--platform=node',
    '--target=node20',
    `--outbase=${ROOT}`,
    `--outdir=${outDir}`,
  ],
  { stdio: ['ignore', 'ignore', 'inherit'] },
);

// Copy non-TypeScript files along: the runtime image only takes dist/,
// without the .sql migrations runMigrations() silently reported "nothing to do".
const ASSET_EXT = ['.sql', '.txt'];
// postgres/ has no TypeScript, but startup/databaseRoles.ts sends its app-role.sql from the image.
const ASSET_DIRS = [...SRC_DIRS, 'postgres'];
/** @param {string} dir @param {string} out */
function copyAssets(dir, out) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      n += copyAssets(abs, out);
      continue;
    }
    if (!ASSET_EXT.includes(path.extname(entry.name))) continue;
    const dst = path.join(out, path.relative(ROOT, abs));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(abs, dst);
    n++;
  }
  return n;
}
// Clear away what no longer exists in the source: a migration from another
// branch would otherwise stay in dist/ and run along. Only what the inversion
// of copyAssets() identifies as sourceless is deleted.
/**
 * A built file or copied asset whose source is gone.
 * @param {string} out @param {string} abs
 */
function orphaned(out, abs) {
  const ext = path.extname(abs);
  const compiled = ext === '.js';
  if (!compiled && !ASSET_EXT.includes(ext)) return false;
  // Inversion of copyAssets(): dst = out + (abs - ROOT)
  const source = path.join(ROOT, path.relative(out, abs));
  // A module moved into a folder of the same name would otherwise be shadowed by its old .js:
  // require('./x') prefers x.js over x/index.js.
  const sources = compiled ? [source.slice(0, -3) + '.ts', source] : [source];
  return !sources.some(f => fs.existsSync(f));
}

/**
 * Remove orphaned copies.
 * @param {string} out root of the build target
 * @returns {string[]} the removed paths, relative to ROOT
 */
function removeOrphaned(out) {
  /** @type {string[]} */
  const route = [];
  /** @param {string} dir */
  function goBy(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        goBy(abs);
        continue;
      }
      if (!orphaned(out, abs)) continue;
      fs.unlinkSync(abs);
      route.push(path.relative(out, abs));
    }
  }
  for (const dir of ASSET_DIRS) goBy(path.join(out, dir));
  return route;
}

if (OUTDIR) {
  let assets = 0;
  for (const dir of ASSET_DIRS) assets += copyAssets(path.join(ROOT, dir), OUTDIR);
  // src/contract/legacy.ts reads the sunset dates from the registry at the root, next to dist/server.js.
  fs.copyFileSync(path.join(ROOT, 'compat.json'), path.join(OUTDIR, 'compat.json'));
  assets++;
  // tsconfig also checks the scripts (noImplicitAny).
  /** @type {string[]} */
  const route = removeOrphaned(OUTDIR);
  console.log(`[build-ts] ${assets} non-TS file(s) copied along (${ASSET_EXT.join(', ')})`);
  // By name into the build log, so that nothing disappears silently.
  if (route.length) console.log(`[build-ts] ${route.length} orphaned file(s) removed: ${route.join(', ')}`);
  // The version belongs to the build, not into the working tree (scripts/version.js).
  const { buildVersion, writeVersion } = require('./version');
  const version = buildVersion();
  writeVersion(OUTDIR, version);
  console.log(`[build-ts] Version ${version}`);
}

console.log('[build-ts] Done.');
