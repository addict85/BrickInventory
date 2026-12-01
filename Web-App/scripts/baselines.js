#!/usr/bin/env node
/**
 * Counts that may only fall, with their limits in test/baselines.json. `--check` fails when a
 * count is above its baseline; `--update` (npm run baselines:update) lowers every baseline to
 * the measured value and never raises one. Lint, format and test-type limits live there too.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const WEB = path.join(__dirname, '..');
const FILE = path.join(WEB, 'test', 'baselines.json');
const KNOWN = path.join(WEB, '.dependency-cruiser-known-violations.json');

const read = (/** @type {string} */ rel) => fs.readFileSync(path.join(WEB, rel), 'utf8');
/** @param {string} dir @param {RegExp} name @returns {string[]} paths relative to WEB */
function files(dir, name) {
  const out = [];
  for (const e of fs.readdirSync(path.join(WEB, dir), { withFileTypes: true, recursive: true })) {
    const rel = path.relative(WEB, path.join(e.parentPath, e.name)).split(path.sep).join('/');
    if (e.isFile() && name.test(e.name) && !rel.includes('node_modules')) out.push(rel);
  }
  return out.sort();
}
const count = (/** @type {string[]} */ list, /** @type {RegExp} */ re) =>
  list.reduce((n, f) => n + (read(f).match(re) || []).length, 0);
const appModules = () =>
  require('./build-frontend')
    .appModule()
    .map(f => `public/js/${f}`);
const server = () => ['src', 'routes', 'jobs', 'db', 'clients', 'startup'].flatMap(d => files(d, /\.ts$/));
const tests = () =>
  fs
    .readdirSync(path.join(WEB, 'test'))
    .filter(n => n.endsWith('.js'))
    .map(n => `test/${n}`);

/** Each metric with why it should fall; the value is counted on the tree as it is. */
const METRICS = {
  /** A UI catch without message shows "empty" instead of "failed"; many are deliberate (storage). */
  uiSilentCatches: () => {
    const { catches, silentInBrowser } = require(path.join(WEB, 'test', 'helpers', 'catches'));
    return appModules().reduce((n, f) => n + catches(read(f)).filter(silentInBrowser).length, 0);
  },
  /** Catches in src/ that only report and carry on hide the error from the caller. */
  reportedOnlyCatches: () => {
    const { catches, onlyReported } = require(path.join(WEB, 'test', 'helpers', 'catches'));
    return files('src', /\.ts$/).reduce((n, f) => n + catches(read(f)).filter(onlyReported).length, 0);
  },
  /** Side effects whose failure is only logged; write paths throw instead (docs/architecture.md). */
  logAndContinue: () => count(server(), /\blogAndContinue\(/g),
  reportAndDeliver: () => count(server(), /\breportAndDeliver\(/g),
  /** rawHtml() inserts a string as markup without escaping; html`` escapes every value. */
  rawHtml: () => count(appModules(), /(?<![\w.])(?<!function )rawHtml\(/g),
  /** Raw input bypasses the contract check; routes read req.input/req.queryArgs. */
  rawRequestInRoutes: () => count(files('routes', /\.ts$/), /\breq\.(?:body|query)\b/g),
  /** data-style overrides every theme and phone rule; styling belongs in styles.css. */
  inlineStylesIndexHtml: () =>
    [...read('public/index.html').matchAll(/<[a-zA-Z][^>]*?\sdata-style="([^"]*)"/g)].filter(
      m => (m[1] ?? '').trim().replace(/;$/, '') !== 'display:none',
    ).length,
  /** A fixed pause is too short under load; tests wait for a condition (helpers/time.js). */
  fixedWaitsInTests: () =>
    count(tests(), /\bawait (?:sleep|tick)\(\d{3,}\)|setTimeout\(\s*r(?:esolve)?\s*,\s*\d{3,}\s*\)/g),
  /** Bent module loading checks a setup that does not exist in operation. */
  testsBendingRequire: () =>
    [...tests(), ...files('test/helpers', /\.js$/)].filter(f => /\.prototype\.require\s*=|\._load\s*=/.test(read(f)))
      .length,
  /** Comments in tests written as German sentences; the server code has none (ratchets.test.js). */
  germanCommentLinesInTests: () => {
    const { germanCommentLines } = require(path.join(WEB, 'test', 'helpers', 'german-comments'));
    return [...tests(), ...files('test/helpers', /\.js$/)].reduce((n, f) => n + germanCommentLines(read(f)).length, 0);
  },
  /** routerServer assembles its own routers, bypassing session and admin checks of buildApp. */
  testsWithRouterServer: () => tests().filter(f => /\brouterServer\(/.test(read(f))).length,
  /** Tests that read source text instead of running the code (test/helpers/structure-checks.js). */
  sourceReadingTests: () => {
    const { STRUCTURE_FILES, STRUCTURE_CHECKS } = require(path.join(WEB, 'test', 'helpers', 'structure-checks'));
    return Object.keys(STRUCTURE_FILES).length + Object.keys(STRUCTURE_CHECKS).length;
  },
};

/** Import edges between UI views that dependency-cruiser still accepts (known violations). */
function pruneKnownViolations() {
  const r = spawnSync(
    process.execPath,
    [
      path.join(WEB, 'node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs'),
      '--output-type',
      'json',
      ...DEPS_SCOPE,
    ],
    { cwd: WEB, encoding: 'utf8', maxBuffer: 1 << 28 },
  );
  /** @typedef {{ from: string, to: string, rule: { name: string } }} Violation */
  const key = (/** @type {Violation} */ v) => `${v.from} ${v.to} ${v.rule.name}`;
  const now = new Set(JSON.parse(r.stdout).summary.violations.map(key));
  /** @type {Violation[]} */
  const known = JSON.parse(fs.readFileSync(KNOWN, 'utf8'));
  const kept = known.filter(v => now.has(key(v)));
  fs.writeFileSync(KNOWN, `${JSON.stringify(kept, null, 2)}\n`);
  return known.length - kept.length;
}

/** What npm run deps cruises. */
const DEPS_SCOPE = ['src', 'routes', 'jobs', 'db', 'clients', 'startup', 'server.ts', 'public/js', 'public/i18n.js'];

/** Every known key takes the smaller of baseline and measurement; keys without a measurement stay. */
function lower(/** @type {Record<string, number>} */ baselines, /** @type {Record<string, number>} */ actual) {
  const out = { ...baselines };
  for (const [k, v] of Object.entries(actual)) if (k in out) out[k] = Math.min(out[k] ?? v, v);
  return out;
}

/** @returns {Record<string, number>} */
function measure() {
  return Object.fromEntries(Object.entries(METRICS).map(([k, f]) => [k, f()]));
}

function main() {
  const mode = process.argv[2];
  /** @type {Record<string, number>} */
  const baselines = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const actual = measure();
  const over = Object.keys(actual).filter(k => !((actual[k] ?? 0) <= (baselines[k] ?? -1)));
  for (const k of Object.keys(actual)) console.log(`${k}: ${actual[k]} (baseline ${baselines[k]})`);
  if (mode === '--update') {
    fs.writeFileSync(FILE, `${JSON.stringify(lower(baselines, actual), null, 2)}\n`);
    console.log(`known dependency violations pruned: ${pruneKnownViolations()}`);
  }
  if (over.length) {
    console.error(`above the baseline (never raised automatically): ${over.join(', ')}`);
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { METRICS, measure, lower, DEPS_SCOPE, FILE };
