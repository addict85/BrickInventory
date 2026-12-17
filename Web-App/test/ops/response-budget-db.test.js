/**
 * Response-time budget of the pages opened most: the collection list, the finance overview and a set
 * detail, for an account with a few hundred sets, through the production middleware chain
 * (testServer). The limits are generous on purpose: CI runs four files at once on a shared runner, so
 * the budget only catches a query that went from milliseconds to seconds (a lost index, N+1), not
 * a few percent.
 *
 * Counter-checks (to be measured on the first run, each alone):
 *   A  BUDGET_MS.list set to 1 → red: “the collection list stays within its budget”
 *   B  `SELECT pg_sleep(0.05)` per set in readSets() (an N+1 stand-in) → red: “the collection list
 *      stays within its budget”
 *   C  BUDGET_MS.detail set to 1 → red: “a set detail stays within its budget”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();

const SETS = 400;
const RUNS = 20;
/** p95 limits in milliseconds; see the header for why they are this wide. */
const BUDGET_MS = { list: 1500, overview: 1500, detail: 500 };

/** The 95th percentile of the durations of `RUNS` sequential calls, after one warm-up call. */
async function p95(/** @type {string} */ url) {
  const first = await fetch(url);
  assert.equal(first.status, 200, `${url}: ${await first.text()}`);
  await first.arrayBuffer().catch(() => {});
  /** @type {number[]} */
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    const r = await fetch(url);
    await r.arrayBuffer();
    times.push(performance.now() - start);
    assert.equal(r.status, 200);
  }
  times.sort((a, b) => a - b);
  return times[Math.ceil(0.95 * times.length) - 1] ?? Infinity;
}

test('response-time budget of list, overview and detail', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const USER = `budget-${process.pid}`;
  const PREFIX = `9${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [USER]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [USER])).id;
  const numbers = `SELECT $1::text || g || '-1' AS sn, g FROM generate_series(1, $2::int) g`;
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, num_parts, source)
       SELECT sn, 'Budget ' || g, 2000 + g % 25, 50 + g, 'api' FROM (${numbers}) n
     ON CONFLICT (set_num) DO NOTHING`,
    [PREFIX, SETS],
  );
  await db.run(
    `INSERT INTO set_catalog (set_number) SELECT sn FROM (${numbers}) n ON CONFLICT (set_number) DO NOTHING`,
    [PREFIX, SETS],
  );
  await db.run(`INSERT INTO sets (user_id, set_number) SELECT $3::int, sn FROM (${numbers}) n`, [PREFIX, SETS, uid]);
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition)
       SELECT $3::int, sn, 1 + g % 3, 20 + g % 200, CASE WHEN g % 2 = 0 THEN 'N' ELSE 'U' END FROM (${numbers}) n`,
    [PREFIX, SETS, uid],
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run('DELETE FROM set_catalog WHERE set_number LIKE $1', [`${PREFIX}%`]).catch(() => {});
    await db.run('DELETE FROM rb_sets WHERE set_num LIKE $1', [`${PREFIX}%`]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });

  await t.test('the collection list stays within its budget', async () => {
    const all = await (await fetch(`${base}/api/v2/sets`)).json();
    assert.equal(all.total, SETS, 'the list does not carry the seeded sets');
    const ms = await p95(`${base}/api/v2/sets`);
    assert.ok(ms <= BUDGET_MS.list, `p95 ${ms.toFixed(0)} ms > ${BUDGET_MS.list} ms`);
  });

  await t.test('the finance overview stays within its budget', async () => {
    const ms = await p95(`${base}/api/v2/finance/overview`);
    assert.ok(ms <= BUDGET_MS.overview, `p95 ${ms.toFixed(0)} ms > ${BUDGET_MS.overview} ms`);
  });

  await t.test('a set detail stays within its budget', async () => {
    const ms = await p95(`${base}/api/v2/sets/${PREFIX}${SETS / 2}-1`);
    assert.ok(ms <= BUDGET_MS.detail, `p95 ${ms.toFixed(0)} ms > ${BUDGET_MS.detail} ms`);
  });
});
