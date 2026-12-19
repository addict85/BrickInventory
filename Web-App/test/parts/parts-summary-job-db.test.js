/**
 * The parts summary is rebuilt by a job, not beside the request: a stale summary files one waiting job per
 * account and answers without building. The job builds it, a second run finds it current, and a rebuild
 * after a change writes only the groups that changed (an untouched row keeps its xmin).
 *
 * Counter-checks (18.12.2026, each alone):
 *   A  summaryFresh() calls rebuildSummary() itself instead of requestRebuild() → red: “a stale summary
 *      files one job” (no job, and the state is already built)
 *   B  enqueueOwn() without `key` → red: the same test (two pending jobs after the second ask)
 *   C  summaryMerge() without the WHERE … IS DISTINCT FROM → red: “a rebuild writes only what changed”
 *      (the untouched groups carry a new xmin)
 *   D  the DELETE of the `gone` CTE left out → red: the same test (pa2 is still in the summary)
 *   E  rebuildSummaryJob() without its check of the built state → red: “the job builds, a second run …”
 *      (the second run rewrites the rows: new xmin)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const sources = require('../helpers/sources');
const _req = sources.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { holdsSet, holdsPart } = require('../helpers/inventory');

test('parts summary as a job, written group by group', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const PS = _req('src/parts/summary.js');
  const job = sources
    .testServices()
    .jobQueue.registeredKinds()
    .find((/** @type {any} */ k) => k.kind === 'parts_summary');
  const NAME = `psjob-${process.pid}`,
    SN = `PSJ${process.pid}-1`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const U = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  await db.run(`INSERT INTO part_catalog (part_number, part_name) VALUES ('pa1','Eins'),('pa2','Zwei'),('pa3','Drei'),
                ('pa4','Vier') ON CONFLICT (part_number) DO NOTHING`);
  await holdsSet(db, U, SN, 1);
  for (const [nr, color, qty] of /** @type {const} */ ([
    ['pa1', 5, 2],
    ['pa2', 1, 1],
    ['pa3', 5, 4],
  ]))
    await holdsPart(db, U, nr, { setNumber: SN, colorId: color, quantity: qty });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [U]).catch(() => {});
    await db.run('DELETE FROM set_parts WHERE set_number = $1', [SN]).catch(() => {});
    await db.run(`DELETE FROM part_catalog WHERE part_number IN ('pa1','pa2','pa3','pa4')`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const pending = async () =>
    (
      await db.all(`SELECT user_id FROM jobs WHERE type = 'parts_summary' AND status = 'pending' AND user_id = $1`, [U])
    ).map((/** @type {any} */ r) => r.user_id);
  const built = async () =>
    (await db.get('SELECT built_version FROM parts_summary_state WHERE user_id = $1', [U]))?.built_version ?? null;
  /** @returns {Promise<Map<string, { quantity: number; xmin: string }>>} */
  const rows = async () =>
    new Map(
      (
        await db.all(
          `SELECT part_key || '|' || color_id AS k, total_quantity::int AS quantity, xmin::text AS xmin
             FROM parts_summary WHERE user_id = $1`,
          [U],
        )
      ).map((/** @type {any} */ r) => [r.k, { quantity: r.quantity, xmin: r.xmin }]),
    );

  await t.test('a stale summary files one job and answers without building', async () => {
    assert.equal(await PS.summaryFresh(U, { strict: true }), false);
    assert.equal(await PS.summaryFresh(U), false, 'without any state the caller reads live');
    assert.deepEqual(await pending(), [U], 'one waiting job per account');
    assert.equal(await built(), null, 'the request built nothing itself');
  });

  await t.test('the job builds, a second run finds the summary current', async () => {
    await job.run({ user_id: U }, {});
    assert.equal(await PS.summaryFresh(U, { strict: true }), true);
    const first = await rows();
    assert.deepEqual([...first].map(([k, r]) => [k, r.quantity]).sort(), [
      ['pa1|5', 2],
      ['pa2|1', 1],
      ['pa3|5', 4],
    ]);
    await job.run({ user_id: U }, {});
    assert.deepEqual(await rows(), first, 'nothing rewritten');
  });

  await t.test('a rebuild writes only what changed', async () => {
    const before = await rows();
    await db.run(`DELETE FROM parts WHERE user_id = $1 AND part_number = 'pa2'`, [U]);
    await holdsPart(db, U, 'pa4', { setNumber: SN, colorId: 5, quantity: 3 });
    await db.run(`UPDATE set_parts SET quantity = 6 WHERE set_number = $1 AND part_number = 'pa3'`, [SN]);
    await PS.rebuildNow(U);
    const after = await rows();
    assert.deepEqual([...after].map(([k, r]) => [k, r.quantity]).sort(), [
      ['pa1|5', 2],
      ['pa3|5', 6],
      ['pa4|5', 3],
    ]);
    assert.equal(after.get('pa1|5')?.xmin, before.get('pa1|5')?.xmin, 'pa1 did not change and was not written');
    assert.notEqual(after.get('pa3|5')?.xmin, before.get('pa3|5')?.xmin, 'pa3 changed and was written');
  });
});
