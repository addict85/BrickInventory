/**
 * Log lines reach app_logs in batches through one INSERT at a time; while the database is slow the
 * lines wait up to a fixed cap, past it the oldest are dropped and counted (app_logs_dropped_total).
 * Shutdown writes every batch that is left.
 *
 * Counter-checks (17.12.2026, each alone):
 *   A  `if (sink.writing) return sink.writing;` removed in emptyLog() → red: “a slow database gets one
 *      INSERT at a time …” (a second INSERT while the first hangs)
 *   B  the `dropped.inc` for buffer_full removed → red: “… the oldest lines over the cap are dropped and counted”
 *   C  the loop in stopLog() replaced by one emptyLog() → red: “shutdown writes every batch that is left”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');

const load = buildAndRequire();
const { installLog, logToDatabase, stopLog, log } = load('src/infra/log.js');
const { renderMetrics } = load('src/infra/metrics.js');

/** A pool whose INSERTs wait until `release()`; `rows` counts what arrived per statement. */
function slowPool() {
  /** @type {number[]} */
  const rows = [];
  /** @type {(() => void)[]} */
  let open = [];
  return {
    rows,
    pending: () => open.length,
    release() {
      const now = open;
      open = [];
      for (const r of now) r();
    },
    query(/** @type {string} */ sql, /** @type {unknown[]} */ values) {
      if (!sql.startsWith('INSERT')) return Promise.resolve();
      rows.push((values ?? []).length / 2);
      return new Promise(r => open.push(() => r(undefined)));
    },
  };
}

async function droppedFull() {
  const line = (await renderMetrics())
    .split('\n')
    .find((/** @type {string} */ l) => l.startsWith('app_logs_dropped_total{reason="buffer_full"}'));
  return line ? Number(line.split(' ').at(-1)) : 0;
}

const quiet = { out: () => {}, err: () => {}, now: () => 0 };

test('a slow database gets one INSERT at a time, and the oldest lines over the cap are dropped and counted', async t => {
  const back = installLog(quiet);
  t.after(back);
  const pool = slowPool();
  logToDatabase(pool);
  const before = await droppedFull();
  for (let i = 0; i < 2600; i++) log.info(`line ${i}`);
  await new Promise(r => setImmediate(r));
  assert.deepEqual([pool.pending(), pool.rows], [1, [500]], 'one INSERT with one batch in flight');
  // 2600 lines: 500 in flight, 2000 wait, 100 over the cap.
  assert.equal((await droppedFull()) - before, 100);
  pool.release();
  await new Promise(r => setImmediate(r));
  assert.equal(pool.pending(), 1, 'the next full batch follows the first');
  const stopped = stopLog();
  for (let i = 0; i < 10 && pool.pending(); i++) {
    pool.release();
    await new Promise(r => setImmediate(r));
  }
  await stopped;
});

test('shutdown writes every batch that is left', async t => {
  const back = installLog(quiet);
  t.after(back);
  /** @type {number[]} */
  const rows = [];
  logToDatabase({
    query: (/** @type {string} */ sql, /** @type {unknown[]} */ values) => {
      if (sql.startsWith('INSERT')) rows.push((values ?? []).length / 2);
      return Promise.resolve();
    },
  });
  await new Promise(r => setImmediate(r));
  rows.length = 0;
  // Below a full batch nothing is written before FLUSH_MS, so stopLog() has all 1200 lines to write.
  const stopping = [];
  for (let i = 0; i < 1200; i++) stopping.push(`line ${i}`);
  for (const l of stopping) log.info(l);
  await stopLog();
  assert.equal(
    rows.reduce((a, b) => a + b, 0),
    1200,
    `written per INSERT: ${rows.join(', ')}`,
  );
});
