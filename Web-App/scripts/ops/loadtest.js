#!/usr/bin/env node
/**
 * Load profile — how does the server behave under CONCURRENT requests?
 */

const fs = require('node:fs');
const path = require('node:path');
const { fork } = require('node:child_process');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const ROOT = path.join(__dirname, '..', '..');
const DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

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
const DURATION_S = arg('dauer', 10); // measurement duration per pass
const N_SETS = arg('sets', 800); // collection size (as in pass 119)
const PARTS_PER_SET = arg('parts-per-set', 75); // 75 × 800 = 60,000 parts; the CI budget run takes 20 × 5,000
// With --latency the p95 of the budgeted endpoints is checked against scripts/ops/latency-budget.json
// (sequential calls, no side load); over it, exit code 1. The concurrent pass is left out then.
const LATENCY = process.argv.includes('--latency')
  ? /** @type {{ runs: number, endpoints: Record<string, { p95_ms: number, runs?: number }> }} */ (
      require(path.join(__dirname, 'latency-budget.json'))
    )
  : null;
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
     *   lists: string[], lists_p95_ms: number, max_error_rate: number, event_loop_p99_ms: number }} */ (
      require(path.join(__dirname, 'loadtest-budget.json')).concurrent
    )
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
const db = dbModule.createDb(
  dbModule.dbConfigFromEnvironment(
    require(path.join(__dirname, '..', '..', 'dist', 'src', 'infra', 'config.js')).config(),
  ),
);
// The routes call the areas via their wiring, as in the server.
const wiring = require(path.join(ROOT, 'dist/startup/wiring.js'));
const services = wiring.buildServices(db);

/**
 * Readable text of a caught error.
 *
 * Deliberately an own, short version instead of src/infra/error: this script
 * runs as a standalone tool via `node`, without the build — it cannot
 * load a TypeScript module at all. The rule is the same: a thrown
 * string or an object without `message` should not end as "undefined".
 * @param {unknown} e
 * @returns {string}
 */
function errorText(e) {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  // The detour via the intermediate variable is necessary because `typeof e === 'object'`
  // narrows the type to `object`, which knows no `message`.
  const m = e ? /** @type {any} */ (e).message : undefined;
  if (typeof m === 'string' && m) return m;
  // `String([])` is empty — see src/infra/error.ts, found there.
  return e === null || e === undefined ? 'unknown error' : String(e) || 'unknown error';
}

const USER = { id: null, username: 'loadtest-user', sid: require('node:crypto').randomBytes(24).toString('hex') };

// ── Seed: a collection of realistic size ────────────────────────────────────
async function seed() {
  console.log(`Seed: ${N_SETS} sets, parts and price history …`);
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchemaOnce();

  await db.run(`INSERT INTO users (username, password_hash) VALUES ($1, 'x')`, [USER.username]);
  USER.id = (await db.get(`SELECT id FROM users WHERE username = $1`, [USER.username])).id;
  // A real session row: the database proves the account of every request from its id (migration 0150).
  await db.run(
    `INSERT INTO user_sessions (sid, sess, expire) VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), $2, now() + interval '1 day')`,
    [USER.sid, JSON.stringify({ cookie: {}, userId: USER.id, username: USER.username })],
  );

  await db.run(`INSERT INTO rb_themes (id, name) SELECT g, 'Theme '||g FROM generate_series(1, 12) g
                ON CONFLICT (id) DO NOTHING`);
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts)
     SELECT (10000+g)||'-1', 'Set '||g, 1990 + (g % 35), 1 + g%12, 100 + (g*7)%8000
       FROM generate_series(1, $1) g
     ON CONFLICT (set_num) DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO set_catalog (set_number, minifigs)
     SELECT (10000+g)||'-1', g%9 FROM generate_series(1, $1) g
     ON CONFLICT (set_number) DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO sets (user_id, set_number)
     SELECT $1, (10000+g)||'-1' FROM generate_series(1, $2) g`,
    [USER.id, N_SETS],
  );

  // Acquisitions: since migration 0036 they are the ONLY source of the
  // piece count. 1 to 3 copies per set, spread over two years.
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, purchase_price, condition, quantity, created_at)
     SELECT $1, (10000+g)||'-1', 20 + (g%400), CASE WHEN g%3=0 THEN 'U' ELSE 'N' END,
            1 + (g%3),
            NOW() - ((g % 700) || ' days')::interval
       FROM generate_series(1, $2) g`,
    [USER.id, N_SETS],
  );

  // Parts: ~75 per set — with 800 sets that yields the order of magnitude 60,000
  // from the measurements of pass 119.
  await db.run(
    `INSERT INTO part_catalog (part_number, part_name)
     SELECT DISTINCT (3000 + (g*13 + p) % 900)::text, 'Part '||((g*13+p)%900)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT (part_number) DO NOTHING`,
    [N_SETS, PARTS_PER_SET],
  );
  await db.run(
    `INSERT INTO part_color_catalog (part_number, color_id, color_name)
     SELECT DISTINCT (3000 + (g*13 + p) % 900)::text, (p % 60), 'Color '||(p % 60)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT (part_number, color_id) DO NOTHING`,
    [N_SETS, PARTS_PER_SET],
  );
  // BrickLink numbers already looked up: otherwise every parts list starts a reload over the network.
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bl_id)
     SELECT 'part', part_number, part_number FROM part_catalog ON CONFLICT DO NOTHING`,
  );
  // The piece count of a part from a set is in the set's contents (set_parts), not in parts.
  await db.run(
    `INSERT INTO set_parts (set_number, part_number, color_id, quantity)
     SELECT (10000+g)||'-1', (3000 + (g*13 + p) % 900)::text, (p % 60), 1 + (p % 4)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT DO NOTHING`,
    [N_SETS, PARTS_PER_SET],
  );
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
     SELECT $1, set_number, part_number, color_id, 'set' FROM set_parts`,
    [USER.id],
  );

  await db.run(
    `INSERT INTO minifigs_catalog (fig_number, fig_name)
     SELECT DISTINCT 'fig'||((g*3+m)%2500), 'Minifig '||((g*3+m)%2500)
       FROM generate_series(1, $1) g, generate_series(1, 4) m
     ON CONFLICT (fig_number) DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO set_minifigs (set_number, fig_number, quantity)
     SELECT (10000+g)||'-1', 'fig'||((g*3+m)%2500), 1
       FROM generate_series(1, $1) g, generate_series(1, 4) m
     ON CONFLICT DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO minifigs (user_id, set_number, fig_number, source)
     SELECT $1, set_number, fig_number, 'set' FROM set_minifigs`,
    [USER.id],
  );

  // Manual parts with a purchase each: the data export writes one line per purchase, and GuV and overview
  // value every manual part. Without them a statement per part would never show in the cost budget; outside
  // the latency run 200 are enough for that and keep the concurrent run comparable with earlier ones.
  await db.run(
    `INSERT INTO parts (user_id, part_number, color_id, source)
     SELECT $1::int, part_number, color_id, 'manual' FROM part_color_catalog
      ORDER BY part_number, color_id LIMIT $2
     ON CONFLICT DO NOTHING`,
    [USER.id, LATENCY ? null : 200],
  );
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price)
     SELECT $1, part_number, color_id, 1 + (color_id % 5), 0.05 + (color_id % 40) / 100.0
       FROM parts WHERE user_id = $1 AND source = 'manual'`,
    [USER.id],
  );

  // Market prices per condition — without them the finance endpoints compute on nothing.
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity)
     SELECT (10000+g)||'-1', c, 'EUR', 10+(g%300), 30+(g%500), 60+(g%800), 31+(g%500), 5
       FROM generate_series(1, $1) g, (VALUES ('N'),('U')) AS t(c)`,
    [N_SETS],
  );

  // Price history: 180 days, but with gaps (not every set writes daily).
  await db.run(
    `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     SELECT (10000+g)||'-1', 'N', 'EUR', 30 + (g%500) + d*0.05, 31 + (g%500),
            (CURRENT_DATE - (180 - d))::timestamptz + interval '9 hours'
       FROM generate_series(1, $1) g, generate_series(1, 180) d
      WHERE (d + g) % 4 = 0`,
    [N_SETS],
  );

  // The parts summary as the job builds it: the statistics and list then read it, as in a real household.
  const rebuild = services.jobQueue.registeredKinds().find((/** @type {any} */ k) => k.kind === 'parts_summary');
  await rebuild.run({ user_id: USER.id }, {});
  // Statistics as a database in use has them: otherwise the plans of the first seconds depend on whether
  // autovacuum (naptime one minute) has looked at the fresh tables yet.
  await db.run('ANALYZE');

  /** @param {string} t table name — hard-wired below, no input */
  const countRows = async t => (await db.get(`SELECT count(*)::int n FROM ${t}`)).n;
  console.log(
    `  → sets ${await countRows('sets')}, parts ${await countRows('parts')}, ` +
      `minifigs ${await countRows('minifigs')}, price_history ${await countRows('price_history')}\n`,
  );
}

// The throttle allows one account 1,200 units per five minutes; 50 real users are 50 accounts, here they
// share one. The concurrent check measures the server, not that budget, so the throttle lets everything pass.
if (CONCURRENT) {
  /** @type {any} */ (services).throttle = {
    ...services.throttle,
    claimApiBudget: async () => ({ units: 0, jobs: 0, allowed: true, rest_s: 1 }),
  };
}

// ── The real stack, as in the parity test ───────────────────────────────────
// The app from startup/app.ts (buildApp); only the session store is provided,
// so that the run gets by without login.
function buildApp() {
  return require(path.join(ROOT, 'dist/startup/app.js')).buildApp({
    pool: db.pool,
    config: require(path.join(ROOT, 'dist/src/infra/config.js')).config(),
    sessionSecret: 'lasttest-sitzungsgeheimnis-lang-genug',
    services,
    sessionStorage: (/** @type {any} */ req, /** @type {any} */ _res, /** @type {any} */ next) => {
      req.session = { userId: USER.id, username: USER.username, isAdmin: false };
      req.sessionID = USER.sid;
      next();
    },
  });
}

// The endpoints a session actually touches: open the gallery, page through
// parts, look at finances. The id names the endpoint in loadtest-budget.json.
/** @type {Array<[string, string, string]>} */
const PATHS = [
  ['gallery-1', 'Galerie (Seite 1)', '/api/v2/sets?page=1&page_size=60'],
  ['gallery-5', 'Galerie (Seite 5)', '/api/v2/sets?page=5&page_size=60'],
  ['parts-list', 'Teile-Liste', '/api/v2/parts?page=1&page_size=60'],
  ['parts-search', 'Teile-Suche', '/api/v2/parts?search=Part%201&page=1&page_size=60'],
  ['parts-stats', 'Teile-Statistik', '/api/v2/parts/stats'],
  ['minifigs', 'Minifiguren', '/api/v2/minifigs?page=1&page_size=60'],
  ['valuation', 'Bewertung Sets', '/api/v2/finance/valuation'],
  ['pnl', 'GuV', '/api/v2/finance/pnl'],
  ['overview', 'Finanzübersicht', '/api/v2/finance/overview?period=year'],
];

// What --latency measures against scripts/ops/latency-budget.json: the large reads of a big collection.
// The id names the endpoint there.
/** @type {Array<[string, string, string]>} */
const LATENCY_PATHS = [
  ['gallery', 'Galerie (Seite 1)', '/api/v2/sets?page=1&page_size=60'],
  ['gallery-value', 'Galerie nach Wert (Seite 1)', '/api/v2/sets?sort=value_desc&page=1&page_size=60'],
  ['gallery-value-deep', 'Galerie nach Wert (Seite 40)', '/api/v2/sets?sort=pnl_desc&page=40&page_size=60'],
  ['pnl', 'GuV', '/api/v2/finance/pnl'],
  ['overview', 'Finanzübersicht', '/api/v2/finance/overview?period=year'],
  ['overview-pieces', 'Finanzübersicht mit Teilen und Figuren', '/api/v2/finance/overview?period=year&pieces=1'],
  ['curve', 'Wertkurve (Zeitraumwechsel)', '/api/v2/finance/curve?period=month'],
  ['export', 'Datenexport (ZIP)', '/api/v2/settings/export/data'],
];

/**
 * @param {number[]} arr
 * @param {number} p  share between 0 and 1, e.g. 0.5 for the median
 */
/**
 * @param {number[]} arr
 * @param {number} p
 * @returns {number}
 */
const percentile = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  // The index is capped by the Math.min and the list is not empty —
  // `?? 0` is the assurance for the checker, not a second case.
  return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
};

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

async function main() {
  await seed();
  const app = buildApp();
  const srv = app.listen(0);
  const base = `http://localhost:${srv.address().port}`;
  if (LATENCY) {
    await measureLatency(base, LATENCY);
    srv.close();
    await db.pool.end();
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
  await db.pool.end();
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
  const imported = catalogImport(budget.import_rows);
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

/**
 * @param {Awaited<ReturnType<typeof concurrentPass>>} pass
 * @param {Record<string, number>} alone
 */
function printPass(pass, alone) {
  console.log(`\n${pass.total} requests in ${pass.sec.toFixed(1)} s = ${(pass.total / pass.sec).toFixed(0)}/s`);
  console.log(`event loop delay p99 ${pass.loopP99Ms.toFixed(1)} ms\n`);
  console.log('Endpoint                    alone     p50     p95     max   factor   n');
  console.log('─'.repeat(76));
  for (const [, name] of PATHS) {
    // An endpoint no user hit during the runtime has no measurements.
    const w = pass.measurement[name] ?? [];
    const reference = alone[name] ?? 0;
    const p50 = percentile(w, 0.5),
      p95 = percentile(w, 0.95),
      max = Math.max(0, ...w);
    const factor = reference > 0 ? p50 / reference : 0;
    console.log(
      `${name.padEnd(24)} ${reference.toFixed(0).padStart(6)}  ${p50.toFixed(0).padStart(6)}  ` +
        `${p95.toFixed(0).padStart(6)}  ${max.toFixed(0).padStart(6)}  ${factor.toFixed(1).padStart(6)}x  ${String(w.length).padStart(4)}`,
    );
  }
}

/**
 * @param {string} label
 * @param {Awaited<ReturnType<typeof concurrentPass>>} pass
 * @param {NonNullable<typeof CONCURRENT>} budget
 * @param {string[]} over
 * @param {boolean} latency  whether the lists' p95 counts in this pass (not beside an import)
 */
function checkPass(label, pass, budget, over, latency) {
  const rate = pass.total ? pass.errors / pass.total : 1;
  if (rate > budget.max_error_rate) over.push(`${label}: error rate ${(rate * 100).toFixed(2)} %`);
  if (pass.loopP99Ms > budget.event_loop_p99_ms)
    over.push(`${label}: event loop delay p99 ${pass.loopP99Ms.toFixed(1)} ms, budget ${budget.event_loop_p99_ms} ms`);
  if (!latency) return;
  for (const [id, name] of PATHS) {
    if (!budget.lists.includes(id)) continue;
    const p95 = percentile(pass.measurement[name] ?? [], 0.95);
    if (p95 > budget.lists_p95_ms)
      over.push(`${label}: ${name} p95 ${p95.toFixed(0)} ms, budget ${budget.lists_p95_ms} ms`);
  }
}

/**
 * The catalog import of inventory_parts in its own process, as the jobs service forks it.
 * @param {number} rows
 * @returns {Promise<{ ok: boolean, seconds: number, error?: string }>}
 */
async function catalogImport(rows) {
  const { DATA_DIR } = require(path.join(ROOT, 'dist/src/infra/appPaths.js'));
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'inventory_parts.csv.tmp');
  const out = fs.createWriteStream(file);
  out.write('inventory_id,part_num,color_id,quantity,is_spare,img_url\n');
  for (let i = 0; i < rows; i++)
    if (!out.write(`${1 + Math.floor(i / 40)},${3000 + (i % 900)},${i % 60},${1 + (i % 4)},f,\n`))
      await new Promise(r => out.once('drain', r));
  await new Promise(r => out.end(r));
  const t0 = Date.now();
  return new Promise(resolve => {
    const worker = fork(path.join(ROOT, 'dist/jobs/csvImportWorker.js'), [], { env: process.env });
    /** @type {string | undefined} */
    let failure;
    worker.on('message', (/** @type {any} */ m) => {
      if (m?.type === 'error') failure = String(m.error);
    });
    worker.on('exit', code => {
      fs.rmSync(file, { force: true });
      const seconds = (Date.now() - t0) / 1000;
      resolve(
        code === 0 && !failure ? { ok: true, seconds } : { ok: false, seconds, error: failure ?? `exit ${code}` },
      );
    });
    worker.send({ task: 'inventory_parts' });
  });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
