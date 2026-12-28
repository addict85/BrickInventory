#!/usr/bin/env node
/**
 * Load profile — how does the server behave under CONCURRENT requests?
 */

const path = require('node:path');
const { DEFAULTS, seedHousehold } = require('./household-seed');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const ROOT = path.join(__dirname, '..', '..');
const DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '';

if (!DB_URL) {
  console.error('Please set TEST_DATABASE_URL (the schema in it gets EMPTIED).');
  process.exit(1);
}
if (/prod|live/i.test(DB_URL)) {
  console.error(`The connection looks like production; aborted: ${DB_URL}`);
  process.exit(1);
}
process.env.DATABASE_URL = DB_URL;
// The measured account has no code generator; with the default `all` every call would answer 403.
process.env.REQUIRE_SECOND_FACTOR ??= 'admins';

// ── Arguments ───────────────────────────────────────────────────────────────
/**
 * Read a command line argument as a number.
 * @param {string} name
 * @param {number} fallback
 * @returns {number}
 */
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? Number(process.argv[i + 1]) : fallback;
}
const CONCURRENT_ARG = process.argv.includes('--concurrent');
const USERS = arg('users', CONCURRENT_ARG ? 50 : 20); // concurrent virtual users
const DURATION_S = arg('duration', arg('dauer', 10)); // measurement duration per pass; --dauer is the former name
const THINK_MS = arg('think-ms', 0); // mean pause of a virtual user between two calls
// With --latency the p95 of the budgeted endpoints is checked against scripts/ops/latency-budget.json
// (sequential calls, no side load); over it, exit code 1. The concurrent pass is left out then.
const LATENCY = process.argv.includes('--latency')
  ? /** @type {{ runs: number, endpoints: Record<string, { p95_ms: number, runs?: number }> }} */ (
      require(path.join(__dirname, 'latency-budget.json'))
    )
  : null;
// The household to measure (household-seed.js); the latency run holds many more manual parts than a home, because
// finances and export value every one of them.
const SIZE = {
  ...DEFAULTS,
  sets: arg('sets', DEFAULTS.sets),
  partsPerSet: arg('parts-per-set', DEFAULTS.partsPerSet),
  manualParts: arg('manual-parts', LATENCY ? 18_000 : DEFAULTS.manualParts),
  historyDays: arg('history-days', DEFAULTS.historyDays),
  dailyHistory: process.argv.includes('--daily-history'),
};
// With --budget the cost per request is checked against scripts/ops/loadtest-budget.json; over it, exit code 1.
const BUDGET = process.argv.includes('--budget')
  ? /** @type {Record<string, { statements: number; connections: number }>} */ (
      require(path.join(__dirname, 'loadtest-budget.json')).endpoints
    )
  : null;

// With --concurrent the concurrent pass is checked against the `concurrent` block of loadtest-budget.json:
// p95 of the lists, error rate and event-loop delay (p99), the latter also while a catalog import runs.
const CONCURRENT = process.argv.includes('--concurrent')
  ? /** @type {{ duration_s: number, import_duration_s: number, import_rows: number,
     *   lists: string[], lists_p95_ms: number, max_error_rate: number, event_loop_p99_ms: number,
     *   think_ms: number }} */ (require(path.join(__dirname, 'loadtest-budget.json')).concurrent)
  : null;

// Counts every statement and every connection taken from a pool: what one request costs the database.
const pg = require('pg');
const usage = { statements: 0, connections: 0 };
/** @type {any} */
const clientProto = pg.Client.prototype;
/** @type {any} */
const poolProto = pg.Pool.prototype;
const query = clientProto.query;
clientProto.query = function (/** @type {any[]} */ ...a) {
  usage.statements++;
  return query.apply(this, a);
};
const connect = poolProto.connect;
poolProto.connect = function (/** @type {any[]} */ ...a) {
  usage.connections++;
  return connect.apply(this, a);
};

const dbModule = require(path.join(ROOT, 'dist/db/database.js'));
const { config } = require(path.join(ROOT, 'dist/src/infra/config.js'));
// The routes call the areas via their wiring, as in the server.
const wiring = require(path.join(ROOT, 'dist/startup/wiring.js'));
const { catalogImport } = require('./loadtest-import');
const { rolesFor, freshDatabase, dropRoles, environmentOf } = require('./loadtest-db');
const { PATHS, LATENCY_PATHS, percentile, errorText, printPass, checkPass } = require('./loadtest-report');
const ROLES = rolesFor(DB_URL);

/** The measured account, set once it is seeded. */
const USER = { id: 0, username: '', sid: '' };

// The throttle allows one account 1,200 units per five minutes; 50 real users are 50 accounts, here they
// share one. The concurrent check measures the server, not that budget, so the throttle lets everything pass.
/** @param {any} services */
function withoutThrottle(services) {
  services.throttle = {
    ...services.throttle,
    claimApiBudget: async () => ({ units: 0, jobs: 0, allowed: true, rest_s: 1 }),
  };
}

/** An account has ten places for finance answers (two run, eight wait), the eleventh request gets 429. Here all
 * users share one account, so the waiting room grows by them; two at a time stay, as they protect the pool.
 * @param {{ waiting: number }} queue */
function roomForAllUsers(queue) {
  queue.waiting = Math.max(queue.waiting, USERS);
}

/** The access a process with this environment has; the measured one must not hold a superuser's connection.
 * @param {Record<string, string>} access */
function accessWith(access) {
  Object.assign(process.env, access);
  return dbModule.createDb(dbModule.dbConfigFromEnvironment(config()));
}

// ── The real stack, as in the parity test ───────────────────────────────────
// The app from startup/app.ts (buildApp); only the session store is provided,
// so that the run gets by without login.
/** @param {any} db @param {any} services */
function buildApp(db, services) {
  return require(path.join(ROOT, 'dist/startup/app.js')).buildApp({
    pool: db.pool,
    config: config(),
    sessionSecret: 'lasttest-sitzungsgeheimnis-lang-genug',
    services,
    sessionStorage: (/** @type {any} */ req, /** @type {any} */ _res, /** @type {any} */ next) => {
      req.session = { userId: USER.id, username: USER.username, isAdmin: false };
      req.sessionID = USER.sid;
      next();
    },
  });
}

/**
 * Measure a route once.
 * @param {string} base
 * @param {string} path
 */
async function miss(base, path) {
  const t0 = process.hrtime.bigint();
  const r = await fetch(base + path);
  await r.arrayBuffer(); // read the response completely
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ms, ok: r.status === 200, status: r.status };
}

/**
 * Database cost per request: statements and pool connections, alone; with --budget checked against it.
 * @param {string} base
 */
async function measureCost(base) {
  console.log('\nDatabase cost per request (mean of 5):');
  /** @type {string[]} */
  const overBudget = [];
  for (const [id, name, path] of PATHS) {
    const before = { ...usage };
    for (let i = 0; i < 5; i++) await miss(base, path);
    // Work a request leaves behind (setImmediate) counts towards it: wait until it is done.
    await new Promise(r => setTimeout(r, 50));
    const per = (/** @type {'statements' | 'connections'} */ k) => (usage[k] - before[k]) / 5;
    console.log(
      `  ${name.padEnd(24)} ${per('statements').toFixed(1).padStart(6)} statements  ${per('connections').toFixed(1).padStart(5)} connections`,
    );
    const limit = BUDGET?.[id];
    if (!limit) continue;
    for (const k of /** @type {const} */ (['statements', 'connections']))
      if (per(k) > limit[k]) overBudget.push(`${name}: ${per(k).toFixed(1)} ${k}, budget ${limit[k]}`);
  }
  if (BUDGET) reportBudget(BUDGET, overBudget);
}

/** @param {NonNullable<typeof BUDGET>} budget @param {string[]} overBudget */
function reportBudget(budget, overBudget) {
  const missing = PATHS.filter(([id]) => !budget[id]).map(([id]) => id);
  if (missing.length) overBudget.push(`no budget for ${missing.join(', ')}`);
  if (!overBudget.length) {
    console.log('\n✅ Every endpoint within its budget.');
    return;
  }
  process.exitCode = 1;
  console.log('\n⚠️  Over budget (scripts/ops/loadtest-budget.json):');
  for (const line of overBudget) console.log(`  ${line}`);
}

/**
 * p95 of sequential calls per budgeted endpoint; over the budget the exit code is 1. A failed call is
 * red as well: a fast error is no fast endpoint.
 * @param {string} base
 * @param {NonNullable<typeof LATENCY>} budget
 */
async function measureLatency(base, budget) {
  console.log(`\np95 of ${budget.runs} sequential calls (scripts/ops/latency-budget.json):`);
  /** @type {string[]} */
  const over = [];
  for (const [id, name, p] of LATENCY_PATHS) {
    const limit = budget.endpoints[id];
    if (!limit) {
      over.push(`no budget for ${id}`);
      continue;
    }
    // The first call builds what a session builds once (stored valuation, query plans).
    await miss(base, p);
    const w = [];
    for (let i = 0; i < (limit.runs ?? budget.runs); i++) {
      const r = await miss(base, p);
      if (!r.ok) over.push(`${name}: HTTP ${r.status}`);
      w.push(r.ms);
    }
    const p95 = percentile(w, 0.95);
    console.log(`  ${name.padEnd(30)} p95 ${p95.toFixed(0).padStart(6)} ms   budget ${limit.p95_ms} ms`);
    if (p95 > limit.p95_ms) over.push(`${name}: p95 ${p95.toFixed(0)} ms, budget ${limit.p95_ms} ms`);
  }
  if (over.length) {
    process.exitCode = 1;
    console.log('\n⚠️  Over the latency budget:');
    for (const line of over) console.log(`  ${line}`);
  } else console.log('\n✅ Every endpoint within its latency budget.');
}

/** Empties the database, builds schema and roles as in production and fills it as superuser. */
async function prepare() {
  await freshDatabase(DB_URL, ROLES, accessWith);
  const db = accessWith({ DATABASE_URL: DB_URL });
  console.log(`Seed: ${SIZE.sets} sets, parts and ${SIZE.historyDays} days of price history …`);
  const [main] = await seedHousehold({ db, services: wiring.buildServices(db), size: SIZE });
  Object.assign(USER, main);
  await db.pool.end();
}

/** Without market prices the finance endpoints compute on nothing and every number below is too good: the
 * seed's currency once differed from the accounts', and the budget stayed green.
 * @param {string} base */
async function assertMarketPrices(base) {
  const r = await fetch(`${base}/api/v2/finance/overview?period=max`);
  const { positions, chart, currency } = await r.json();
  if (positions.valued < positions.total * 0.9 || chart.points.length < Math.min(12, SIZE.historyDays / 31))
    throw new Error(
      `the seeded household has no market prices in ${currency}: ${positions.valued} of ${positions.total} positions ` +
        `valued, ${chart.points.length} points in the curve`,
    );
  console.log(`Market prices: ${positions.valued} of ${positions.total} positions, ${chart.points.length} months.\n`);
}

async function main() {
  try {
    await prepare();
    const db = accessWith(environmentOf(DB_URL, ROLES, 'web'));
    // A superuser or the tables' owner would skip row security, and every number below with it.
    if ((await db.asSuperuserConnected()) || (await db.escapesRowSecurity()))
      throw new Error('the measured role escapes row security');
    console.log(`Measured as ${ROLES.app.name}: row security applies.\n`);
    await measure(db).finally(() => db.pool.end());
  } finally {
    await dropRoles(DB_URL, ROLES);
  }
}

/** @param {any} db */
async function measure(db) {
  const services = wiring.buildServices(db);
  if (CONCURRENT) withoutThrottle(services);
  roomForAllUsers(require(path.join(ROOT, 'dist/src/http/accountLimit.js')).PAGE_QUEUE);
  const app = buildApp(db, services);
  const srv = app.listen(0);
  const base = `http://localhost:${srv.address().port}`;
  await assertMarketPrices(base);
  if (LATENCY) {
    await measureLatency(base, LATENCY);
    srv.close();
    return;
  }

  // Warm-up: the first hit builds caches and query plans.
  for (const [, , path] of PATHS) await miss(base, path).catch(() => {});

  // ── Pass 1: alone (reference) ───────────────────────────────────────────────
  console.log('Reference without side load (5 calls each, median):');
  // The types are here because `{}` has no keys for the checker —
  // `allein[name] = …` would otherwise be a write to a field that
  // does not exist according to the type.
  /** @type {Record<string, number>} */
  const alone = {};
  for (const [, name, path] of PATHS) {
    // The median is computed ONCE and kept in a variable instead of
    // reading it from the map again after writing. That is not only
    // type-safe (a read access on a map can be empty), but also says
    // better what happens here.
    const w = [];
    for (let i = 0; i < 5; i++) w.push((await miss(base, path)).ms);
    const median = percentile(w, 0.5);
    alone[name] = median;
    console.log(`  ${name.padEnd(24)} ${median.toFixed(0).padStart(6)} ms`);
  }

  await measureCost(base);

  // ── Pass 2: USERS concurrently, for DURATION_S ──────────────────────────────
  console.log(`\n${USERS} concurrent users, ${CONCURRENT?.duration_s ?? DURATION_S} s …`);
  const pass = await concurrentPass(base, CONCURRENT?.duration_s ?? DURATION_S);
  printPass(pass, alone);

  if (CONCURRENT) await concurrentBudget(base, pass, alone, CONCURRENT);
  const errorList = Object.entries(pass.error);
  if (errorList.length) {
    // A run with errors does not measure what it claims to: red, also for the test that starts the script.
    process.exitCode = 1;
    console.log('\n⚠️  Errors:');
    for (const [k, n] of errorList) console.log(`  ${n}× ${k}`);
  } else {
    console.log('\n✅ No errors; every response HTTP 200.');
  }
  console.log('\nReading aid: "factor" is p50 divided by "alone". Close to 1 = the');
  console.log('endpoint carries the load; clearly above = it becomes the bottleneck.');

  srv.close();
}

/**
 * The concurrent pass against its budget, then the same load while the catalog import runs in its own process.
 * @param {string} base
 * @param {Awaited<ReturnType<typeof concurrentPass>>} pass
 * @param {Record<string, number>} alone
 * @param {NonNullable<typeof CONCURRENT>} budget
 */
async function concurrentBudget(base, pass, alone, budget) {
  /** @type {string[]} */
  const over = [];
  checkPass('without import', pass, budget, over, true);
  console.log(`\n${USERS} concurrent users while the catalog import loads ${budget.import_rows} rows …`);
  const imported = catalogImport(budget.import_rows, environmentOf(DB_URL, ROLES, 'jobs'));
  const during = await concurrentPass(base, budget.import_duration_s);
  const result = await imported;
  console.log(`  import: ${result.ok ? `${result.seconds.toFixed(1)} s` : `failed (${result.error})`}`);
  if (!result.ok) over.push(`catalog import failed: ${result.error}`);
  printPass(during, alone);
  checkPass('during import', during, budget, over, false);
  if (over.length) {
    process.exitCode = 1;
    console.log('\n⚠️  Over the concurrent budget (scripts/ops/loadtest-budget.json, `concurrent`):');
    for (const line of over) console.log(`  ${line}`);
  } else console.log('\n✅ Lists, error rate and event loop within the concurrent budget.');
}

/** A person reads before the next click; without a pause the pass measures saturation, not latency. */
function thinkPause() {
  const think = CONCURRENT?.think_ms ?? THINK_MS;
  return think ? new Promise(r => setTimeout(r, think * (0.5 + Math.random()))) : Promise.resolve();
}

/**
 * USERS virtual users call random endpoints for `seconds`; the event-loop delay is sampled meanwhile.
 * @param {string} base
 * @param {number} seconds
 */
async function concurrentPass(base, seconds) {
  /** @type {Record<string, number[]>} */
  const measurement = Object.fromEntries(PATHS.map(([, n]) => [n, []]));
  /** @type {Record<string, number>} */
  const error = {};
  const end = Date.now() + seconds * 1000;
  let total = 0;
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();

  /** @param {number} id */
  const userRow = async id => {
    // Staggered start, so that not all run in lockstep.
    await new Promise(r => setTimeout(r, (id * 37) % 250));
    while (Date.now() < end) {
      await thinkPause();
      const entry = PATHS[Math.floor(Math.random() * PATHS.length)];
      if (!entry) continue; // PATHS is never empty; this tells the checker
      const [, name, p] = entry;
      try {
        const { ms, ok, status } = await miss(base, p);
        measurement[name] ??= [];
        measurement[name].push(ms);
        total++;
        if (!ok) error[`${name} → HTTP ${status}`] = (error[`${name} → HTTP ${status}`] || 0) + 1;
      } catch (e) {
        total++;
        error[`${name} → ${errorText(e)}`] = (error[`${name} → ${errorText(e)}`] || 0) + 1;
      }
    }
  };
  const t0 = Date.now();
  await Promise.all(Array.from({ length: USERS }, (_, i) => userRow(i)));
  loop.disable();
  const sec = (Date.now() - t0) / 1000;
  const errors = Object.values(error).reduce((a, b) => a + b, 0);
  return { measurement, error, total, sec, errors, loopP99Ms: loop.percentile(99) / 1e6 };
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
