#!/usr/bin/env node
/**
 * Coverage from the V8 files of a test run (test-run.js --coverage):
 * server from dist/, UI via the source map of the measurement bundle down into public/js/, run by
 * jsdom and by Chrome (test/helpers/app-browser.js writes its counts as V8 files). An own evaluation
 * instead of `c8 report`: c8 discarded the UI's functions when rewriting the source map paths
 * (everything 100 %, 0 functions).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TARGET = path.join(ROOT, 'coverage');
const BUNDLES = path.join(ROOT, 'dist', 'coverage-bundle', 'app.bundle.js');
/** Areas of the limits: prefix relative to ROOT. */
const AREAS = {
  total: '',
  server: 'dist/',
  clients: 'dist/clients/',
  jobs: 'dist/jobs/',
  ui: 'public/js/',
};

const nm = (/** @type {string} */ p) => require(path.join(ROOT, 'node_modules', p));

const DIST = path.join(ROOT, 'dist') + path.sep;
/** Only the server (dist/) and the measurement bundle count; node_modules, jsdom and Node itself do not. */
const relevantFor =
  (bundle = BUNDLES) =>
  (/** @type {{ url: string }} */ s) => {
    if (!s.url.startsWith('file://')) return false;
    const p = new URL(s.url).pathname;
    return p === bundle || (p.startsWith(DIST) && !p.startsWith(path.dirname(BUNDLES)));
  };
const relevant = relevantFor();

/** @typedef {{ functionName: string, ranges: { startOffset: number }[] }} V8Function */
/**
 * esbuild wraps every module a part's import() reaches in a function named after its path (relative to the
 * build's working folder: `public/js/…` or `generic/…`), and the
 * source map stretches that function over the whole original file. v8-to-istanbul lets the last
 * range over a line win, and V8 lists the wrapper after the module's functions: every function never
 * called counted as run. Applied first (after the bundle's own outer function), each function keeps
 * its count.
 * @param {V8Function[]} functions
 */
function wrappersFirst(functions) {
  const rank = (/** @type {V8Function} */ f) =>
    f.ranges[0]?.startOffset === 0 ? 0 : /^(?:public\/js\/)?[\w./-]+\.js$/.test(f.functionName) ? 1 : 2;
  return [...functions].sort((a, b) => rank(a) - rank(b));
}

/**
 * Writes finished V8 files back filtered: a process with jsdom otherwise leaves
 * several MB, a whole run several GB. Half-written files stay
 * for the next pass.
 * @param {string} v8 @param {Set<string>} done
 */
function compact(v8, done = new Set()) {
  for (const f of fs.readdirSync(v8).filter(n => n.endsWith('.json') && !done.has(n))) {
    const file = path.join(v8, f);
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    fs.writeFileSync(file, JSON.stringify({ result: data.result.filter(relevant) }));
    done.add(f);
  }
  return done;
}

/**
 * compact() every 5 s, which pause() drains and stops while timed files run alone; nothing runs before resume().
 * @param {string} v8
 */
function compactor(v8) {
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  const done = new Set();
  return {
    pause() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      compact(v8, done);
    },
    resume() {
      if (timer) return;
      timer = setInterval(() => compact(v8, done), 5000);
      timer.unref();
    },
  };
}

async function report(v8 = path.join(TARGET, 'v8'), target = TARGET, bundle = BUNDLES) {
  const { mergeProcessCovs } = nm('@bcoe/v8-coverage');
  const v2i = nm('v8-to-istanbul');
  const libCoverage = nm('istanbul-lib-coverage');
  const measured = [];
  for (const f of fs.readdirSync(v8).filter(n => n.endsWith('.json'))) {
    const { result } = JSON.parse(fs.readFileSync(path.join(v8, f), 'utf8'));
    measured.push({ result: result.filter(relevantFor(bundle)) });
  }
  const map = libCoverage.createCoverageMap({});
  for (const script of mergeProcessCovs(measured).result) {
    const file = new URL(script.url).pathname;
    // Sources of the source map outside of public/js (esbuild helpers) do not count.
    const converter = v2i(
      file,
      file === bundle ? 0 : undefined,
      {},
      (/** @type {string} */ q) =>
        file === bundle && !path.resolve(path.dirname(bundle), q).startsWith(path.join(ROOT, 'public', 'js')),
    );
    await converter.load();
    converter.applyCoverage(file === bundle ? wrappersFirst(script.functions) : script.functions);
    map.merge(converter.toIstanbul());
    converter.destroy();
  }
  return write(map, target);
}

/** Reports and areas.json of a coverage map; coverage-final.json lets shards be merged (merge()). */
function write(/** @type {any} */ map, target = TARGET) {
  const libReport = nm('istanbul-lib-report');
  const reports = nm('istanbul-reports');
  fs.mkdirSync(target, { recursive: true });
  const context = libReport.createContext({ dir: target, coverageMap: map, sourceFinder: () => '' });
  for (const kind of ['json', 'lcovonly', 'json-summary', 'text-summary']) reports.create(kind).execute(context);
  const areas = summarize(map);
  fs.writeFileSync(path.join(target, 'areas.json'), `${JSON.stringify(areas, null, 2)}\n`);
  return areas;
}

/**
 * The coverage of a sharded run: every shard measured part of the files, a line counts as covered
 * when one shard covered it. Paths are the same on every runner (same checkout location).
 * @param {string[]} dirs searched for coverage-final.json
 */
function merge(dirs, target = TARGET) {
  const libCoverage = nm('istanbul-lib-coverage');
  const map = libCoverage.createCoverageMap({});
  const found = dirs.flatMap(d =>
    fs
      .readdirSync(d, { recursive: true })
      .map(String)
      .filter(f => path.basename(f) === 'coverage-final.json')
      .map(f => path.join(d, f)),
  );
  if (!found.length) throw new Error(`no coverage-final.json under ${dirs.join(', ')}`);
  for (const f of found) map.merge(JSON.parse(fs.readFileSync(f, 'utf8')));
  return { areas: write(map, target), parts: found.length };
}

/**
 * Line coverage per area in percent, one decimal place, plus `branches` over everything: lines alone
 * stay high while the error and fallback paths of a line go untested.
 */
function summarize(/** @type {any} */ map) {
  /** @type {Record<string, { hit: number, total: number }>} */
  const sum = Object.fromEntries([...Object.keys(AREAS), 'branches'].map(k => [k, { hit: 0, total: 0 }]));
  for (const file of map.files()) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const summary = map.fileCoverageFor(file).toSummary();
    const row = summary.lines;
    for (const [k, prefix] of Object.entries(AREAS)) {
      const b = sum[k];
      if (!b || !rel.startsWith(prefix)) continue;
      b.hit += row.covered;
      b.total += row.total;
    }
    const branches = /** @type {{ hit: number, total: number }} */ (sum.branches);
    branches.hit += summary.branches.covered;
    branches.total += summary.branches.total;
  }
  return Object.fromEntries(
    Object.entries(sum).map(([k, s]) => [k, s.total ? Math.floor((1000 * s.hit) / s.total) / 10 : 0]),
  );
}

/** Red if an area falls below its limit; names areas whose limit can be raised. */
function check(
  /** @type {Record<string, number>} */ actual,
  limitsFile = path.join(__dirname, 'coverage-limits.json'),
) {
  /** @type {Record<string, number>} */
  const limits = JSON.parse(fs.readFileSync(limitsFile, 'utf8'));
  const toLittle = Object.entries(limits).filter(([k, s]) => !((actual[k] ?? -1) >= s));
  for (const [k, s] of Object.entries(limits))
    console.log(
      `[coverage] ${k.padEnd(12)} ${String(actual[k]).padStart(5)} % (limit ${s} %)${(actual[k] ?? -1) >= s + 1 ? ' — raise the limit' : ''}`,
    );
  return toLittle.map(([k, s]) => `${k}: ${actual[k]} % < ${s} %`);
}

module.exports = { report, check, compact, compactor, summarize, merge, AREAS };

if (require.main === module) {
  const kind = process.argv[2];
  (async () => {
    if (kind === 'report') {
      console.log(JSON.stringify(await report()));
      return;
    }
    if (kind === 'merge') {
      const { areas, parts } = merge(process.argv.slice(3));
      console.log(`[coverage] ${parts} parts merged: ${JSON.stringify(areas)}`);
      return;
    }
    if (kind === 'check') {
      const file = path.join(TARGET, 'areas.json');
      if (!fs.existsSync(file)) {
        console.error('[coverage] coverage/areas.json is missing; run npm test -- --coverage first');
        process.exit(2);
      }
      const error = check(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (error.length) {
        console.error(`[coverage] below the limit: ${error.join(', ')}`);
        process.exit(1);
      }
      return;
    }
    console.error('usage: node scripts/coverage.js report|merge <dir>…|check');
    process.exit(2);
  })().catch(e => {
    console.error(e);
    process.exit(2);
  });
}
