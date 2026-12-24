#!/usr/bin/env node
'use strict';

/**
 * `npm test`: build once, set up a template database once (base.sql
 * and migrations), then the test files in parallel — each with its own copy of the
 * template (test/helpers/own-db.js). Browser tests run individually afterwards:
 * several Chromium side by side miss the deadlines on weak machines.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { buildUnlessUnchanged } = require('./test-run-build');
const { parseShard, posix, readDurations, shardFiles, allTestFiles, resolveSelection } = require('./test-run-files');
const { createTemplate, cleanUp } = require('./test-run-db');
const { withoutTool, skipped, deadlineError } = require('./test-run-report');
const args = process.argv.slice(2);
const serial = args.includes('--serial');
const coverage = args.includes('--coverage');
const unit = args.includes('--unit');
/** `--shard i/n`, `--summary <file>`, `--aggregate <dir>`, `--durations <file>` take a value; everything else
 * is a test file or folder. */
const option = (/** @type {string} */ name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const shard = parseShard(option('--shard'));
const summaryFile = option('--summary');
const durationsFile = option('--durations');
const valued = new Set(['--shard', '--summary', '--aggregate', '--durations']);
const selection = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));
const COVERAGE = path.join(ROOT, 'coverage');

/** Foreign load on the machine lengthens every file without it having become slower:
 * the deadline grows with the load per core, at most to four times. */
function deadlineAtLast(/** @type {number} */ reason) {
  const last = (os.loadavg()[0] ?? 0) / os.availableParallelism();
  return Math.round(reason * Math.min(4, Math.max(1, last)));
}

/** Seconds per file of this run (scripts/test-durations-reporter.js), keyed like scripts/test-durations.json. */
/** @type {Record<string, number>} */
const measured = {};

/** @param {string} file the reporter's output; removed afterwards */
function noteDurations(file) {
  try {
    const seconds = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [f, sec] of Object.entries(seconds)) measured[posix(f)] = Math.round(Number(sec) * 10) / 10;
  } catch {
    // no report (the run ended before the reporter wrote): nothing measured
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/**
 * A TAP report additionally goes into a file: from it the run reads which
 * files only failed on the deadline.
 * @param {string[]} files @param {number} n @param {Record<string, string>} env @param {number} deadline
 * @returns {Promise<{ code: number, deadline: string[], other: number }>}
 */
function run(files, n, env, deadline = 60_000) {
  if (!files.length) return Promise.resolve({ code: 0, deadline: [], other: 0 });
  // text-output.js keeps text out of the stream of the report frames, expiry.js
  // ends a child that does not end (reasoning there).
  const preloader = [
    '--require',
    path.join(ROOT, 'test', 'helpers', 'text-output.js'),
    '--require',
    path.join(ROOT, 'test', 'helpers', 'expiry.js'),
    ...(env.TEST_DB_TEMPLATE ? ['--require', path.join(ROOT, 'test', 'helpers', 'own-db.js')] : []),
  ];
  const report = path.join(os.tmpdir(), `test-run-${process.pid}-${Date.now()}.tap`);
  const timing = `${report}.json`;
  const reporter = process.stdout.isTTY ? 'spec' : 'tap';
  return new Promise(finished => {
    const p = spawn(
      process.execPath,
      [
        ...preloader,
        '--test',
        `--test-concurrency=${n}`,
        `--test-timeout=${deadline}`,
        `--test-reporter=${reporter}`,
        '--test-reporter-destination=stdout',
        '--test-reporter=tap',
        `--test-reporter-destination=${report}`,
        `--test-reporter=${path.join(__dirname, 'test-durations-reporter.js')}`,
        `--test-reporter-destination=${timing}`,
        ...files,
      ],
      // The file as a whole may take longer than a test, but not forever.
      {
        cwd: ROOT,
        stdio: 'inherit',
        env: { TEST_FILE_DEADLINE_MS: String(Math.max(600_000, 3 * deadline)), ...process.env, ...env },
      },
    );
    p.on('exit', code => {
      const tap = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '';
      fs.rmSync(report, { force: true });
      noteDurations(timing);
      finished({ code: code ?? 1, ...deadlineError(tap, files) });
    });
  });
}

/** Files that only turned green in the follow-up run: they stand at the end of the run
 * and as a warning in the CI, so that a slow test does not stay silent. */
/** @type {string[]} */
const trailing = [];

/** Whatever only failed on the deadline runs again individually: under load a
 * slip, red individually an error. With TEST_NACHLAUF=aus there is no
 * follow-up run, then the deadline overrun is already red. */
async function withFollowUp(
  /** @type {{ code: number, deadline: string[], other: number }} */ r,
  /** @type {Record<string, string>} */ env,
  /** @type {number} */ deadline,
) {
  if (!r.deadline.length) return r.code;
  for (const d of r.deadline) console.log(`::warning title=Deadline exceeded::${d} (deadline ${deadline / 1000} s)`);
  if (process.env.TEST_NACHLAUF === 'aus') {
    console.log(`[test-run] deadline exceeded, no rerun (TEST_NACHLAUF=aus): ${r.deadline.join(', ')}`);
    return r.code || 1;
  }
  console.log(`[test-run] deadline exceeded, rerun one by one: ${r.deadline.join(', ')}`);
  const rerun = await run(r.deadline, 1, env, deadline * 2);
  console.log(`[test-run] rerun ${rerun.code === 0 ? 'green' : 'RED'}: ${r.deadline.length} files`);
  if (rerun.code === 0) trailing.push(...r.deadline);
  return r.other > 0 ? r.code || 1 : rerun.code;
}

/** At the end of the run, not between hundreds of test lines. */
function reportFollowUp() {
  if (!trailing.length) return;
  const text = `${trailing.length} file(s) green only in the rerun, too slow under load: ${trailing.join(', ')}`;
  console.log(`[test-run] WARNING: ${text}`);
  console.log(`::warning title=Rerun::${text}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Rerun\n\n${text}\n`);
    } catch (e) {
      console.log(`[test-run] summary not writable: ${e instanceof Error ? e.message : e}`);
    }
  }
}

/**
 * The closing line of several shards, from the summaries each one wrote (--summary): the same
 * counts as one run, red if a shard is red or missing.
 * @param {string} dir
 */
function aggregate(dir) {
  /** @type {any[]} */
  const parts = fs
    .readdirSync(dir, { recursive: true })
    .map(String)
    .filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
    // Each shard's artifact also carries coverage-final.json; only summaries name their shard.
    .filter(p => typeof p?.shard?.index === 'number');
  const count = parts[0]?.shard?.count ?? 0;
  const seen = new Set(parts.map(p => p.shard?.index));
  const missing = Array.from({ length: count }, (_, i) => i + 1).filter(i => !seen.has(i));
  const sum = (/** @type {string} */ k) => parts.reduce((n, p) => n + (p[k] ?? 0), 0);
  const red = parts.filter(p => p.code !== 0).map(p => p.shard.index);
  const line =
    `[test-run] ${parts.length} shards: ${sum('files')} files, ${sum('serial')} @serial, ${sum('browser')} browser, ` +
    `longest shard ${Math.max(0, ...parts.map(p => p.seconds))} s; skipped: ${sum('skippedBrowser')} browser files ` +
    `without Chrome (CHROME_BIN, SKIP_BROWSER=1), ${sum('skippedCaddy')} Caddy files without Caddy (CADDY_BIN, REQUIRE_CADDY=1)`;
  console.log(line);
  console.log(`[test-run] seconds per shard: ${parts.map(p => `${p.shard.index}: ${p.seconds}`).join(', ')}`);
  const target = path.join(dir, 'test-durations.json');
  // The checked-in numbers with this run's over them: a file to replace scripts/test-durations.json with.
  writeDurations(target, Object.assign(readDurations(), ...parts.map(p => p.durations ?? {})));
  const trailing = parts.flatMap(p => p.trailing ?? []);
  if (trailing.length) console.log(`[test-run] WARNING: green only in the rerun: ${trailing.join(', ')}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${line}\n`);
  if (!count || missing.length) console.log(`[test-run] shards without a summary: ${missing.join(', ') || 'all'}`);
  if (red.length) console.log(`[test-run] red shards: ${red.join(', ')}`);
  return !count || missing.length || red.length ? 1 : 0;
}

/** Report from the V8 files (scripts/coverage.js); the raw data is superfluous afterwards. */
async function reportsCoverage() {
  const areas = await require('./coverage').report(path.join(COVERAGE, 'v8'));
  console.log(`[test-run] coverage (lines %, branches %): ${JSON.stringify(areas)}`);
  fs.rmSync(path.join(COVERAGE, 'v8'), { recursive: true, force: true });
}

/**
 * The files of this run (selection or all of test/, cut to the shard) and their kinds.
 * @param {(f: string) => string} source
 */
function chooseFiles(source) {
  const all = selection.length ? resolveSelection(selection, allTestFiles()) : allTestFiles();
  // Browser files each have their own database, port and Chrome profile; they run
  // separately, because several Chrome per core miss the deadlines (TEST_PARALLEL_BROWSER).
  // Files with `@serial` share something outside their database (data/) and run alone.
  const isBrowser = (/** @type {string} */ f) =>
    /-browser\.test\.js$/.test(f) || /CHROME_BIN|helpers\/app-browser|helpers\/ui-check/.test(source(f));
  const isSerial = (/** @type {string} */ f) => !isBrowser(f) && /@serial\b/.test(source(f));
  // `--unit` keeps only files that name no database, server or browser helper. They run against an
  // unreachable database under REQUIRE_DB=1, so a file this guess gets wrong turns red instead of skipping.
  const needsDb = (/** @type {string} */ f) =>
    /dataOrSkip|accessOrSkip|testData|testAccess|testServer|routerServer|realServer|startApp|TEST_DATABASE_URL|TEST_DB_|initSchema|\.pool\b|CADDY_BIN|helpers\/(db|ui-check|app-browser|jobs|factory|inventory|test-db|server)'/.test(
      source(f),
    );
  const chosen = unit ? all.filter(f => !isBrowser(f) && !isSerial(f) && !needsDb(f)) : all;
  // Each kind runs on its own in a shard (parallel files, then @serial and browser files one or a few at a time).
  const parallel = (/** @type {string} */ f) => !isBrowser(f) && !isSerial(f);
  const files = shard
    ? shardFiles(
        [
          { files: chosen.filter(parallel), parallel: Number(process.env.TEST_PARALLEL) || 4 },
          { files: chosen.filter(isSerial), parallel: 1 },
          { files: chosen.filter(isBrowser), parallel: Number(process.env.TEST_PARALLEL_BROWSER) || 1 },
        ],
        shard,
      )
    : chosen;
  return { files, isBrowser, isSerial };
}

/** The database the template is made from; none in the unit tier. There a file that does reach for
 * the database meets port 1, which refuses at once, and fails under REQUIRE_DB=1 instead of waiting. */
function templateBasis() {
  if (!unit) return process.env.TEST_DATABASE_URL;
  process.env.TEST_DATABASE_URL = 'postgres://unit:unit@127.0.0.1:1/no_database_in_unit_tier';
  process.env.REQUIRE_DB = '1';
  return undefined;
}

/** An own bundle with an embedded source map: the delivered one stays without. @returns {Record<string, string>} */
/** The coverage files' compaction (prepareCoverage): every 5 s while files run, paused for @serial files. */
const compaction = {
  /** @type {ReturnType<typeof setInterval> | null} */
  timer: null,
  done: new Set(),
  /** Compacts what is there now and stops the timer. */
  pause() {
    if (!compaction.timer) return;
    clearInterval(compaction.timer);
    compaction.timer = null;
    require('./coverage').compact(path.join(COVERAGE, 'v8'), compaction.done);
  },
  resume() {
    if (compaction.timer || !coverage) return;
    compaction.timer = setInterval(
      () => require('./coverage').compact(path.join(COVERAGE, 'v8'), compaction.done),
      5000,
    );
    compaction.timer.unref();
  },
};

function prepareCoverage() {
  const withCard = path.join(ROOT, 'dist', 'coverage-bundle', 'app.bundle.js');
  require('./build-frontend').buildBundle(withCard, { sourceMap: true });
  fs.rmSync(COVERAGE, { recursive: true, force: true });
  fs.mkdirSync(path.join(COVERAGE, 'v8'), { recursive: true });
  compaction.resume();
  return { NODE_V8_COVERAGE: path.join(COVERAGE, 'v8'), TEST_BUNDLE: withCard };
}

/**
 * Parallel files first, then the serial ones, then the browser files.
 * @param {{ remaining: string[], single: string[], browser: string[] }} groups
 * @param {{ n: number, nb: number }} width @param {Record<string, string>} env @param {(() => unknown)[]} cleanUps
 */
async function runGroups({ remaining, single, browser }, { n, nb }, env, cleanUps) {
  const deadline = Number(process.env.TEST_DEADLINE_MS) || deadlineAtLast(60_000);
  if (deadline > 60_000)
    console.log(`[test-run] load ${(os.loadavg()[0] ?? 0).toFixed(1)}: deadline per file ${deadline / 1000} s`);
  let code = await withFollowUp(await run(remaining, n, env, deadline), env, deadline);
  // @serial files include time budgets (csv-import-budget-db): the compaction parses the coverage the
  // parallel files left behind, large JSON per process, and would compete with them for the CPU.
  compaction.pause();
  code = (await withFollowUp(await run(single, 1, env, deadline), env, deadline)) || code;
  compaction.resume();
  // Browser tests allow themselves 300 s; the runner's deadline applies per
  // file and must not cut them off before that. TEST_CHROME_SHARED=1: one Chrome for all of them.
  const chromeEnv = await sharedChrome(browser, cleanUps);
  const browserEnv = { ...env, ...chromeEnv };
  return (await withFollowUp(await run(browser, nb, browserEnv, 300_000), browserEnv, 300_000)) || code;
}

async function main() {
  const start = Date.now();
  // A local run without Chrome was green without checking the layout; only an explicit
  // SKIP_BROWSER=1 still allows skipping (children inherit the variable).
  if (process.env.SKIP_BROWSER !== '1') process.env.REQUIRE_BROWSER = '1';
  // A run within a run does not build: parallel files read dist/ and the bundle.
  if (process.env.TEST_RUN_BUILT !== '1') buildUnlessUnchanged();
  /** @type {Record<string, string>} */
  const measurement = { TEST_RUN_BUILT: '1' };
  if (coverage) Object.assign(measurement, prepareCoverage());

  const source = (/** @type {string} */ f) => fs.readFileSync(path.resolve(ROOT, f), 'utf8');
  const { files, isBrowser, isSerial } = chooseFiles(source);
  const browser = files.filter(isBrowser);
  if (serial) {
    const { code } = await run(files, 1, measurement, deadlineAtLast(60_000));
    if (coverage) await reportsCoverage();
    console.log(
      `[test-run] serial, ${Math.round((Date.now() - start) / 1000)} s; ${withoutTool(browser, files, source)}`,
    );
    process.exit(code);
  }
  const single = files.filter(isSerial);
  const remaining = files.filter(f => !browser.includes(f) && !single.includes(f));
  // Twice as many as cores: many files wait for the database or timers.
  const n = Math.max(1, Number(process.env.TEST_PARALLEL) || Math.min(2 * os.availableParallelism(), 8));
  const nb = Math.max(1, Number(process.env.TEST_PARALLEL_BROWSER) || 1);

  const basis = templateBasis();
  /** @type {Record<string, string>} */
  let env = { ...measurement };
  /** @type {import('pg').Client | null} */
  let admin = null;
  let template = '';
  if (basis) {
    ({ admin, template } = await createTemplate(basis));
    env = { ...env, TEST_DB_TEMPLATE: template, TEST_DB_BASIS: basis };
  }
  /** @type {(() => unknown)[]} */
  const cleanUps = [];
  let code = 0;
  try {
    code = await runGroups({ remaining, single, browser }, { n, nb }, env, cleanUps);
  } finally {
    // In registration order, as t.after: Chrome ends before its profile is removed.
    for (const fn of cleanUps) await fn();
    if (admin) {
      await cleanUp(admin, basis ?? '', template, true).catch(() => {});
      await admin.end();
    }
  }
  reportFollowUp();
  if (coverage) await reportsCoverage();
  writeResults({
    shard,
    files: files.length,
    serial: single.length,
    browser: browser.length,
    seconds: Math.round((Date.now() - start) / 1000),
    ...skipped(browser, files, source),
    code,
    trailing,
    durations: measured,
  });
  console.log(
    `[test-run] ${remaining.length} files ${n} in parallel, ${single.length} @serial, ` +
      `${browser.length} browser ${nb} at a time${shard ? `, shard ${shard.index}/${shard.count}` : ''}, ` +
      `${Math.round((Date.now() - start) / 1000)} s; ${withoutTool(browser, files, source)}`,
  );
  process.exit(code);
}

/**
 * With TEST_CHROME_SHARED=1 one headless Chrome serves every browser file, startApp isolating each test
 * in a browser context of its own. Opt-in: one Chrome per file is not slower under load, and a shared one
 * can hang a whole run on one stuck file.
 * @param {string[]} browser @param {(() => unknown)[]} cleanUps
 * @returns {Promise<Record<string, string>>}
 */
async function sharedChrome(browser, cleanUps) {
  if (!browser.length || process.env.TEST_CHROME_SHARED !== '1' || process.env.SKIP_BROWSER === '1') return {};
  const helper = require(path.join(ROOT, 'test', 'helpers', 'app-browser.js'));
  const bin = helper.chrome();
  if (!bin) return {};
  const { wsUrl } = await helper.launchChrome(bin, (/** @type {() => unknown} */ fn) => cleanUps.push(fn));
  return { TEST_CHROME_WS: wsUrl };
}

/**
 * The measured seconds over those already in the file; files that no longer exist drop out, so a
 * moved or deleted test leaves no stale entry.
 * @param {string} file @param {Record<string, number>} seconds
 */
function writeDurations(file, seconds) {
  const exists = new Set(allTestFiles().map(posix));
  const merged = { ...readDurations(file), ...seconds };
  const kept = Object.keys(merged)
    .filter(f => exists.has(f))
    .sort()
    .map(f => [f, merged[f]]);
  fs.writeFileSync(file, `${JSON.stringify(Object.fromEntries(kept), null, 1)}\n`);
  console.log(`[test-run] durations of ${Object.keys(seconds).length} files written to ${file}`);
}

/** What a shard reports to the job that aggregates (--summary), and the seconds per file (--durations).
 * @param {object} summary */
function writeResults(summary) {
  if (summaryFile) fs.writeFileSync(summaryFile, `${JSON.stringify(summary)}\n`);
  if (durationsFile) writeDurations(durationsFile, measured);
}

const together = option('--aggregate');
if (require.main === module && together) process.exit(aggregate(together));
else if (require.main === module)
  main().catch(e => {
    console.error(`[test-run] ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });

module.exports = { cleanUp, shardFiles, parseShard, aggregate, resolveSelection };
