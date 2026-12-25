/**
 * @serial: writes data/inventory_parts.csv.tmp, which the other CSV import files also use.
 *
 * The catalog import within its budget: the full sync (about 1.3 million rows of inventory_parts, the
 * largest table) must stay under 300 MB resident memory and cost little more than reading its file. The
 * test loads a fixture of a tenth of that in the import's own process, as in operation (fork).
 * Time is held against the same file read and split without the database, measured in the same process
 * just before: a runner's speed changes both alike, so the factor holds on any machine, where a fixed
 * number of seconds did not. The statements are counted: the file is written in blocks, never per row.
 * Memory is held to the full 300 MB: the file is read as a stream and written in blocks, so the peak must
 * not grow with the file — a reduced limit would only measure Node. Seconds against a share of 60 s are
 * still printed, for the trend.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   C  catalog_swap_finish() drops the rows instead of swapping (the table stays empty) → red: row count
 * Counter-check (measured 24.12.2026):
 *   A  BLOCK_ROWS = 50 (the former INSERT of 50 rows) → red: “… written in blocks” (2,607 statements instead
 *      of 33) and “… costs at most …” (6.2 times the bare reading instead of about 2.5); the former
 *      fixed limit of 6.0 s stayed green locally (3.64 s)
 * Counter-checks (planned, verify in test phase):
 *   B  csvFileRows() reads the whole file with fs.readFileSync and parses it at once → red: the same test
 *      (peak RSS over the limit with FULL_ROWS in the fixture; with the tenth only when RSS_LIMIT is lowered)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const os = require('node:os');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');

const FULL_ROWS = 1_300_000;
const FULL_SECONDS = 60;
const RSS_LIMIT_MB = 300;
/** The import at most this many times the bare reading of its file (about 2.5 when measured). */
const READ_FACTOR = 5;
/** At most one statement per thousand rows, setup included: blocks, not rows. */
const ROWS_PER_STATEMENT = 1000;
const ROWS = Number(process.env.CSV_BUDGET_ROWS) || 130_000;
const ROOT = path.join(__dirname, '..', '..');

/** Checkpoints so far (PostgreSQL 17 moved them to pg_stat_checkpointer); NaN where neither view answers.
 * @param {{ get: (sql: string) => Promise<{ n: number } | undefined> }} db */
async function checkpointCount(db) {
  for (const sql of [
    'SELECT (num_timed + num_requested)::int AS n FROM pg_stat_checkpointer',
    'SELECT (checkpoints_timed + checkpoints_req)::int AS n FROM pg_stat_bgwriter',
  ]) {
    try {
      const row = await db.get(sql);
      if (row) return row.n;
    } catch {
      // The other view, or none.
    }
  }
  return Number.NaN;
}

test('the catalog import of inventory_parts stays within its time and memory budget', async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  t.after(() => db.pool.end().catch(() => {}));
  const DATA_DIR = _req('src/infra/appPaths.js').DATA_DIR;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'inventory_parts.csv.tmp');
  const out = fs.createWriteStream(file);
  out.write('inventory_id,part_num,color_id,quantity,is_spare,img_url\n');
  for (let i = 0; i < ROWS; i++) {
    // Every tenth name quoted with a comma, as Rebrickable writes them.
    const part = i % 10 === 0 ? `"30${i % 997}pr, ${i}"` : `30${i % 997}pr${i}`;
    const line = `${1 + Math.floor(i / 40)},${part},${i % 200},${1 + (i % 7)},${i % 13 === 0 ? 't' : 'f'},https://cdn.rebrickable.com/media/parts/elements/${4000000 + i}.jpg\n`;
    if (!out.write(line)) await new Promise(r => out.once('drain', r));
  }
  await new Promise(r => out.end(r));
  t.after(() => fs.rmSync(file, { force: true }));

  const script = `
    const pg = require('pg');
    let statements = 0;
    const query = pg.Client.prototype.query;
    pg.Client.prototype.query = function (...a) { statements++; return query.apply(this, a); };
    const { csvFileRows } = require(${JSON.stringify(path.join(ROOT, 'dist', 'src', 'contract', 'csvFormat.js'))});
    const { TASKS } = require(${JSON.stringify(path.join(ROOT, 'dist', 'jobs', 'csvImportWorker.js'))});
    (async () => {
      // The same file read and split without the database: what this machine needs for the bare reading.
      const read = process.hrtime.bigint();
      for await (const _ of csvFileRows(${JSON.stringify(file)}));
      const readSeconds = Number(process.hrtime.bigint() - read) / 1e9;
      const before = process.resourceUsage();
      const started = process.hrtime.bigint();
      const total = await TASKS.inventory_parts();
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      const u = process.resourceUsage();
      const cpuSeconds = (u.userCPUTime + u.systemCPUTime - before.userCPUTime - before.systemCPUTime) / 1e6;
      process.stdout.write(JSON.stringify({ total, seconds, readSeconds, cpuSeconds, statements, maxRssMb: u.maxRSS / 1024 }) + '\\n');
      process.exit(0);
    })().catch(e => { console.error(e); process.exit(1); });`;
  // The budget is the import's, not the coverage counters': they slow the same run several times over.
  const { NODE_V8_COVERAGE: _counters, ...env } = process.env;
  const load = os.loadavg()[0] ?? 0;
  const checkpoints = await checkpointCount(db);
  const run = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, encoding: 'utf8', env });
  const checkpointsDuring = (await checkpointCount(db)) - checkpoints;
  assert.equal(run.status, 0, run.stderr);
  const measured = JSON.parse(run.stdout.trim().split('\n').at(-1) ?? '{}');
  const share = ROWS / FULL_ROWS;
  const secondsLimit = FULL_SECONDS * share;
  // Printed on every run: the trend matters before the limit does.
  t.diagnostic(
    `catalog import: ${measured.total} rows in ${measured.seconds.toFixed(2)} s (share of 60 s: ${secondsLimit.toFixed(1)} s), ` +
      `peak RSS ${measured.maxRssMb.toFixed(0)} MB (limit ${RSS_LIMIT_MB} MB); import CPU ${measured.cpuSeconds.toFixed(2)} s, bare reading ${measured.readSeconds.toFixed(2)} s, ` +
      `${measured.statements} statements, ` +
      `load before ${load.toFixed(1)}, checkpoints during ${checkpointsDuring}`,
  );
  assert.equal(measured.total, ROWS);
  assert.equal((await db.get('SELECT count(*)::int AS n FROM rb_inventory_parts')).n, ROWS);
  assert.ok(
    measured.statements <= ROWS / ROWS_PER_STATEMENT,
    `the import of ${ROWS} rows is written in blocks: ${measured.statements} statements`,
  );
  assert.ok(
    measured.seconds <= READ_FACTOR * measured.readSeconds,
    `the import of ${ROWS} rows costs at most ${READ_FACTOR} times the bare reading of its file: ` +
      `${measured.seconds.toFixed(2)} s against ${measured.readSeconds.toFixed(2)} s`,
  );
  assert.ok(
    measured.maxRssMb < RSS_LIMIT_MB,
    `the import of ${ROWS} rows stays within ${RSS_LIMIT_MB} MB: ${measured.maxRssMb.toFixed(0)} MB`,
  );
  await db.run('DELETE FROM rb_inventory_parts');
});
