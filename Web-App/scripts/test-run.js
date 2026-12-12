#!/usr/bin/env node
'use strict';

/**
 * `npm test`: build once, set up a template database once (base.sql
 * and migrations), then the test files in parallel — each with its own copy of the
 * template (test/helpers/own-db.js). Browser tests run individually afterwards:
 * several Chromium side by side miss the deadlines on weak machines.
 */
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { roles, asRole } = require(path.join(ROOT, 'test', 'helpers', 'roles.js'));
const args = process.argv.slice(2);
const serial = args.includes('--serial');
const coverage = args.includes('--coverage');
const unit = args.includes('--unit');
/** `--shard i/n`, `--summary <file>`, `--aggregate <dir>` take a value; everything else is a test file. */
const option = (/** @type {string} */ name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const shard = parseShard(option('--shard'));
const summaryFile = option('--summary');
const valued = new Set(['--shard', '--summary', '--aggregate']);
const selection = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1] ?? ''));
const COVERAGE = path.join(ROOT, 'coverage');

/** @param {string} url @param {string} name */
const withDb = (url, name) => {
  const u = new URL(url);
  u.pathname = '/' + name;
  return u.toString();
};
/** @param {string} s */
const id = s => `"${s.replace(/"/g, '""')}"`;

/** Foreign load on the machine lengthens every file without it having become slower:
 * the deadline grows with the load per core, at most to four times. */
function deadlineAtLast(/** @type {number} */ reason) {
  const last = (os.loadavg()[0] ?? 0) / os.availableParallelism();
  return Math.round(reason * Math.min(4, Math.max(1, last)));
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
      finished({ code: code ?? 1, ...deadlineError(tap, files) });
    });
  });
}

/** Red files at the top level: which ones only failed on the deadline, how many for other reasons.
 * @param {string} tap @param {string[]} files */
function deadlineError(tap, files) {
  /** @type {string[]} */
  const deadline = [];
  let other = 0;
  for (const block of tap.split(/\n(?=(?:not )?ok \d+ - )/).filter(b => b.startsWith('not ok'))) {
    // The name is the file (it itself ran too long) or a test in it (location).
    const name = /^not ok \d+ - (.*)/.exec(block)?.[1]?.trim() ?? '';
    const place = /location: '(.+?):\d+:\d+'/.exec(block)?.[1] ?? name;
    const file = files.find(d => [name, place].some(x => path.resolve(ROOT, d) === path.resolve(ROOT, x)));
    if (file && /testTimeoutFailure|timed out after/.test(block)) {
      if (!deadline.includes(file)) deadline.push(file);
    } else other++;
  }
  return { deadline, other };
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

/** Everything dist/ and the bundle are built from; a change in any of them means a new build. */
const BUILD_INPUTS = [
  'server.ts',
  'db',
  'src',
  'routes',
  'jobs',
  'clients',
  'startup',
  'public/js',
  'public/locales',
  'public/i18n.js',
  'views',
  'public/share.html',
  'scripts/build-ts.js',
  'scripts/build-frontend.js',
  'package-lock.json',
];
const BUILD_STAMP = path.join(ROOT, 'dist', '.test-build-hash');
const BUNDLE = path.join(ROOT, 'public', 'js', 'app.bundle.js');
const SHARE_BUNDLE = path.join(ROOT, 'public', 'js', 'share.bundle.js');
const CHUNKS = path.join(ROOT, 'public', 'js', 'chunks');
const PAGE = path.join(ROOT, 'public', 'index.html');

/**
 * Entries of a directory, null for a file, undefined if missing. Read and branch on the error rather
 * than stat-then-read, so nothing can change between the check and the use.
 * @param {string} abs @returns {string[] | null | undefined}
 */
function listOrFile(abs) {
  try {
    return fs.readdirSync(abs);
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === 'ENOENT') return undefined;
    if (code === 'ENOTDIR') return null;
    throw e;
  }
}

/** Content hash of BUILD_INPUTS (paths and bytes, not mtimes: a checkout or `touch` alone does not rebuild). */
function buildHash() {
  const hash = require('node:crypto').createHash('sha256');
  const add = (/** @type {string} */ rel) => {
    const abs = path.join(ROOT, rel);
    const entries = listOrFile(abs);
    if (entries === undefined || abs === CHUNKS) return;
    if (entries) {
      for (const e of entries.sort()) if (!e.startsWith('.') && e !== 'node_modules') add(path.join(rel, e));
    } else if (abs !== BUNDLE && abs !== SHARE_BUNDLE && !abs.startsWith(`${BUNDLE}.`)) {
      hash.update(`${rel}\0`).update(fs.readFileSync(abs)).update('\0');
    }
  };
  for (const rel of BUILD_INPUTS) add(rel);
  return hash.digest('hex');
}

/** Build dist/ and the bundle unless the stamp of the last build names the same sources. */
function buildUnlessUnchanged() {
  const want = buildHash();
  let have = '';
  try {
    have = fs.readFileSync(BUILD_STAMP, 'utf8').trim();
  } catch {
    // no stamp yet: build
  }
  if (have === want && fs.existsSync(BUNDLE) && fs.existsSync(SHARE_BUNDLE) && fs.existsSync(PAGE)) {
    console.log('[test-run] sources unchanged since the last build, dist/ and bundle reused');
    return;
  }
  fs.rmSync(BUILD_STAMP, { force: true });
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-ts.js'), '--outdir', path.join(ROOT, 'dist')], {
    stdio: 'ignore',
  });
  require('./build-frontend').buildPage();
  require('./build-frontend').buildDelivery();
  fs.writeFileSync(BUILD_STAMP, `${want}\n`);
}

/** @param {string | undefined} text `i/n`, 1-based @returns {{ index: number, count: number } | null} */
function parseShard(text) {
  if (text === undefined) return null;
  const m = /^(\d+)\/(\d+)$/.exec(text);
  const index = Number(m?.[1]);
  const count = Number(m?.[2]);
  if (!m || count < 1 || index < 1 || index > count) throw new Error(`--shard expects i/n with 1 ≤ i ≤ n, not ${text}`);
  return { index, count };
}

/**
 * The files of shard `index` of `count`: ordered by the hash of their path, then dealt out in turn,
 * so every shard gets its share of slow browser files and the split does not follow the alphabet.
 * @param {string[]} list @param {{ index: number, count: number }} s
 */
function shardFiles(list, s) {
  const crypto = require('node:crypto');
  const hash = (/** @type {string} */ f) =>
    crypto
      .createHash('sha256')
      .update(path.relative(ROOT, path.resolve(ROOT, f)).split(path.sep).join('/'))
      .digest('hex');
  return [...list].sort((a, b) => hash(a).localeCompare(hash(b))).filter((_, i) => i % s.count === s.index - 1);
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
  console.log(`[test-run] coverage (lines %): ${JSON.stringify(areas)}`);
  fs.rmSync(path.join(COVERAGE, 'v8'), { recursive: true, force: true });
}

/**
 * How many files only skip for lack of a tool: without Chrome the browser files are green without
 * having checked. Browser files only skip with SKIP_BROWSER=1 (otherwise REQUIRE_BROWSER=1 is forced);
 * with REQUIRE_CADDY=1 Caddy files fail instead and do not count.
 * @param {string[]} browser @param {string[]} all @param {(f: string) => string} source
 */
function withoutTool(browser, all, source) {
  const { skippedBrowser, skippedCaddy } = skipped(browser, all, source);
  return (
    `skipped: ${skippedBrowser} browser files without Chrome (CHROME_BIN, SKIP_BROWSER=1), ` +
    `${skippedCaddy} Caddy files without Caddy (CADDY_BIN, REQUIRE_CADDY=1)`
  );
}

/** @param {string[]} browser @param {string[]} all @param {(f: string) => string} source */
function skipped(browser, all, source) {
  let chromeFound = true;
  // The same search as the browser tests; the path as an expression, so that tsc does not check the test helper too.
  try {
    chromeFound = !!require(path.join(ROOT, 'test', 'helpers', 'app-browser.js')).chrome();
  } catch {
    /* REQUIRE_BROWSER=1: red instead of silent */
  }
  const caddyFound =
    process.env.REQUIRE_CADDY === '1' ||
    !!process.env.CADDY_BIN ||
    spawnSync('caddy', ['version'], { stdio: 'ignore' }).status === 0;
  const caddy = all.filter(f => /CADDY_BIN/.test(source(f))).length;
  return { skippedBrowser: chromeFound ? 0 : browser.length, skippedCaddy: caddyFound ? 0 : caddy };
}

/**
 * The files of this run (selection or all of test/, cut to the shard) and their kinds.
 * @param {(f: string) => string} source
 */
function chooseFiles(source) {
  const all = selection.length
    ? selection
    : fs
        .readdirSync(path.join(ROOT, 'test'))
        .filter(f => f.endsWith('.test.js'))
        .sort()
        .map(f => path.join('test', f));
  // Browser files each have their own database, port and Chrome profile; they run
  // separately, because several Chrome per core miss the deadlines (TEST_PARALLEL_BROWSER).
  // Files with `@serial` share something outside their database (data/) and run alone.
  const isBrowser = (/** @type {string} */ f) =>
    /-browser\.test\.js$/.test(f) || /CHROME_BIN|helpers\/app-browser|helpers\/oberflaeche-pruefung/.test(source(f));
  const isSerial = (/** @type {string} */ f) => !isBrowser(f) && /@serial\b/.test(source(f));
  // `--unit` keeps only files that name no database, server or browser helper. They run against an
  // unreachable database under REQUIRE_DB=1, so a file this guess gets wrong turns red instead of skipping.
  const needsDb = (/** @type {string} */ f) =>
    /dataOrSkip|accessOrSkip|testData|testAccess|testServer|routerServer|realServer|startApp|TEST_DATABASE_URL|TEST_DB_|initSchema|\.pool\b|CADDY_BIN|helpers\/(db|ui-check|app-browser|jobs|factory|inventory|test-db|server)'/.test(
      source(f),
    );
  const chosen = unit ? all.filter(f => !isBrowser(f) && !isSerial(f) && !needsDb(f)) : all;
  // Each kind is dealt out on its own: browser and @serial files run one after another in a shard.
  const files = shard
    ? [isBrowser, isSerial, (/** @type {string} */ f) => !isBrowser(f) && !isSerial(f)].flatMap(kind =>
        shardFiles(chosen.filter(kind), shard),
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

async function main() {
  const start = Date.now();
  // A local run without Chrome was green without checking the layout; only an explicit
  // SKIP_BROWSER=1 still allows skipping (children inherit the variable).
  if (process.env.SKIP_BROWSER !== '1') process.env.REQUIRE_BROWSER = '1';
  // A run within a run does not build: parallel files read dist/ and the bundle.
  if (process.env.TEST_RUN_BUILT !== '1') buildUnlessUnchanged();
  /** @type {Record<string, string>} */
  const measurement = { TEST_RUN_BUILT: '1' };
  if (coverage) {
    // An own bundle with an embedded source map: the delivered one stays without.
    const withCard = path.join(ROOT, 'dist', 'abdeckung', 'app.bundle.js');
    require('./build-frontend').buildBundle(withCard, { sourceMap: true });
    fs.rmSync(COVERAGE, { recursive: true, force: true });
    fs.mkdirSync(path.join(COVERAGE, 'v8'), { recursive: true });
    Object.assign(measurement, { NODE_V8_COVERAGE: path.join(COVERAGE, 'v8'), TEST_BUNDLE: withCard });
    const done = new Set();
    setInterval(() => require('./coverage').compact(path.join(COVERAGE, 'v8'), done), 5000).unref();
  }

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
    const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
    template = `${decodeURIComponent(new URL(basis).pathname.slice(1))}_template`;
    const a = new Client({ connectionString: basis });
    admin = a;
    await a.connect();
    await cleanUp(a, basis, template, true);
    await a.query(`CREATE DATABASE ${id(template)}`);
    // As in production: first the roles (db-roles), then the schema as owner (migration).
    const r = roles(template);
    createRoles(basis, template, r);
    execFileSync(
      process.execPath,
      [
        '-e',
        "const { db } = require('./dist/startup/wiring.js').wireProcess(); db.initSchemaOnce().then(() => db.pool.end()).catch(e => { console.error(e); process.exit(1); })",
      ],
      {
        cwd: ROOT,
        stdio: ['ignore', 'ignore', 'inherit'],
        env: { ...process.env, DATABASE_URL: asRole(withDb(basis, template), r.own) },
      },
    );
    // The read role only gets its columns once the tables are in place (as at the next `compose up`).
    createRoles(basis, template, r);
    // As after the first start of the jobs service: a web process would otherwise wait for the re-encryption.
    const v = new Client({ connectionString: withDb(basis, template) });
    await v.connect();
    const { LEGACY_STOCK_BRAND } = require(path.join(ROOT, 'dist', 'startup', 'database.js'));
    await v.query(`INSERT INTO run_state (key, value) VALUES ($1, 'test template') ON CONFLICT DO NOTHING`, [
      LEGACY_STOCK_BRAND,
    ]);
    await v.end();
    env = { ...env, TEST_DB_TEMPLATE: template, TEST_DB_BASIS: basis };
  }
  let code = 0;
  try {
    const deadline = Number(process.env.TEST_DEADLINE_MS) || deadlineAtLast(60_000);
    if (deadline > 60_000)
      console.log(`[test-run] load ${(os.loadavg()[0] ?? 0).toFixed(1)}: deadline per file ${deadline / 1000} s`);
    code = await withFollowUp(await run(remaining, n, env, deadline), env, deadline);
    code = (await withFollowUp(await run(single, 1, env, deadline), env, deadline)) || code;
    // Browser tests allow themselves 300 s; the runner's deadline applies per
    // file and must not cut them off before that.
    code = (await withFollowUp(await run(browser, nb, env, 300_000), env, 300_000)) || code;
  } finally {
    if (admin) {
      await cleanUp(admin, basis ?? '', template, true).catch(() => {});
      await admin.end();
    }
  }
  reportFollowUp();
  if (coverage) await reportsCoverage();
  if (summaryFile)
    writeSummary(summaryFile, {
      shard,
      files: files.length,
      serial: single.length,
      browser: browser.length,
      seconds: Math.round((Date.now() - start) / 1000),
      ...skipped(browser, files, source),
      code,
      trailing,
    });
  console.log(
    `[test-run] ${remaining.length} files ${n} in parallel, ${single.length} @serial, ` +
      `${browser.length} browser ${nb} at a time${shard ? `, shard ${shard.index}/${shard.count}` : ''}, ` +
      `${Math.round((Date.now() - start) / 1000)} s; ${withoutTool(browser, files, source)}`,
  );
  process.exit(code);
}

/** postgres/app-role.sh against the template, as the base's superuser.
 * @param {string} basis @param {string} template @param {ReturnType<typeof roles>} r */
function createRoles(basis, template, r) {
  require(path.join(ROOT, 'test', 'helpers', 'app-role.js')).runAppRole(basis, template, r);
}

/**
 * Delete copies of an earlier run and (with `alsoTemplate`) the template,
 * plus databases and roles that tests created under the same stem
 * (test/helpers/test-names.js). Roles afterwards: they can own databases.
 */
async function cleanUp(
  /** @type {import('pg').Client} */ admin,
  /** @type {string} */ basis,
  /** @type {string} */ template,
  alsoTemplate = false,
) {
  const { rows } = await admin.query(
    `SELECT datname FROM pg_database WHERE datname LIKE $1 || '\\_%' OR ($2 AND datname = $1)`,
    [template, alsoTemplate],
  );
  for (const r of rows) await admin.query(`DROP DATABASE IF EXISTS ${id(r.datname)} WITH (FORCE)`);
  const roles = await admin.query(`SELECT rolname FROM pg_roles WHERE rolname LIKE $1 || '\\_%'`, [template]);
  for (const r of roles.rows) {
    await dropOwned(admin, basis, r.rolname).catch((/** @type {Error} */ e) =>
      console.warn(`[test-run] privileges of ${r.rolname} stay: ${e.message}`),
    );
    await admin
      .query(`DROP ROLE IF EXISTS ${id(r.rolname)}`)
      .catch((/** @type {Error} */ e) => console.warn(`[test-run] role ${r.rolname} stays: ${e.message}`));
  }
}

/**
 * DROP ROLE fails while the role still holds grants: migrations grant catalog tables to every
 * web system role on the server, so on a shared server other databases name ours too.
 * DROP OWNED only acts in the connected database, hence once per database with a dependency.
 * @param {import('pg').Client} admin @param {string} basis @param {string} role
 */
async function dropOwned(admin, basis, role) {
  const { rows } = await admin.query(
    `SELECT DISTINCT d.datname FROM pg_shdepend s JOIN pg_database d ON d.oid = s.dbid
      WHERE s.refobjid = (SELECT oid FROM pg_roles WHERE rolname = $1) AND d.datallowconn`,
    [role],
  );
  const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
  for (const { datname } of rows) {
    const c = new Client({ connectionString: withDb(basis, datname) });
    await c.connect();
    try {
      await c.query(`DROP OWNED BY ${id(role)}`);
    } finally {
      await c.end();
    }
  }
}

/** What a shard reports to the job that aggregates (--aggregate). @param {string} file @param {object} summary */
function writeSummary(file, summary) {
  fs.writeFileSync(file, `${JSON.stringify(summary)}\n`);
}

const together = option('--aggregate');
if (require.main === module && together) process.exit(aggregate(together));
else if (require.main === module)
  main().catch(e => {
    console.error(`[test-run] ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });

module.exports = { cleanUp, shardFiles, parseShard, aggregate };
