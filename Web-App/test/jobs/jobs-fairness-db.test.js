/**
 * One account's import queues hundreds of jobs: a job someone waits for, and the jobs of other accounts, must
 * not stand behind them. And a scheduled kind whose next run was never planned gets it back.
 *
 * Counter-checks (measured 26.12.2026, each alone):
 *   A  claimJob() ordering by due_at alone → red: “an interactive job goes before a long queue” and “accounts
 *      take turns”
 *   B  claimableKinds() always c.kinds → red: “the last place stays free for an interactive job”
 *   C  planMissing() without planNext() → red: “a schedule torn off is planned again”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { until } = require('../helpers/time');
const db = S.testData();

test('fair job queue', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const queue = S.testServices().jobQueue;
  const { createWorker } = _req('jobs/jobWorker.js');
  const BULK = `bulk-${process.pid}`,
    ASKED = `asked-${process.pid}`,
    KINDS = [BULK, ASKED];
  for (const kind of KINDS) {
    queue.registerKind({ kind, payload: require('zod').looseObject({}), run: async () => {} });
    await db.run('INSERT INTO job_types (type) VALUES ($1) ON CONFLICT DO NOTHING', [kind]);
  }
  /** @type {number[]} */
  const ids = [];
  for (const n of ['a', 'b'])
    ids.push(
      (
        await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [
          `fair_${n}_${process.pid}`,
        ])
      ).id,
    );
  const [A, B] = ids;
  const clear = () => db.run('DELETE FROM jobs WHERE type = ANY($1)', [KINDS]);
  t.after(async () => {
    await clear();
    await db.run('DELETE FROM job_types WHERE type = ANY($1)', [KINDS]);
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]);
    await S.testAccess().notification.close();
    await db.pool.end().catch(() => {});
  });
  const claim = () => queue.claimJob(KINDS, 60, undefined, [], [], [ASKED]);

  await t.test('an interactive job goes before a long queue', async () => {
    await clear();
    for (let i = 0; i < 20; i++) await queue.enqueue(BULK, {}, { userId: A });
    await queue.enqueue(ASKED, {}, { userId: A });
    assert.equal((await claim())?.type, ASKED);
    assert.equal((await claim())?.type, BULK, 'then the queue as before');
  });

  await t.test('accounts take turns', async () => {
    await clear();
    for (let i = 0; i < 20; i++) await queue.enqueue(BULK, {}, { userId: A });
    await queue.enqueue(BULK, {}, { userId: B });
    await queue.enqueue(BULK, {});
    const order = [];
    for (let i = 0; i < 4; i++) order.push((await claim())?.user_id);
    assert.deepEqual(order, [A, B, null, A], 'one each, then the long queue goes on');
  });

  await t.test('the last place stays free for an interactive job', async () => {
    await clear();
    /** @type {string[]} */
    const started = [];
    /** @type {(() => void)[]} */
    const release = [];
    const hold = (/** @type {string} */ kind) => () => {
      started.push(kind);
      return new Promise(r => release.push(() => r(undefined)));
    };
    const w = createWorker(
      queue,
      { [BULK]: { run: hold(BULK) }, [ASKED]: { run: hold(ASKED), interactive: true } },
      { parallel: 3, tickMs: 20 },
    );
    for (let i = 0; i < 6; i++) await queue.enqueue(BULK, {}, { userId: A });
    w.launch();
    try {
      assert.ok(await until(() => started.length === 2, 5000), `${started.length} started`);
      await w.processOne(); // a further claim finds nothing for the place kept free
      assert.deepEqual(started, [BULK, BULK]);
      await queue.enqueue(ASKED, {}, { userId: B });
      assert.ok(await until(() => started.includes(ASKED), 5000), 'the interactive job waits behind the queue');
    } finally {
      const stopped = w.stop(2000);
      for (const r of release) r();
      await stopped;
    }
  });

  await t.test('a schedule torn off is planned again', async () => {
    const { jobState } = S.testServices();
    const open = async () =>
      (await db.get(`SELECT count(*)::int AS n FROM jobs WHERE dedupe_key = 'plan:cleanup' AND status = 'pending'`)).n;
    await db.run(`DELETE FROM jobs WHERE type = 'cleanup'`);
    assert.equal(await open(), 0);
    await jobState.planMissing();
    await jobState.planMissing();
    assert.equal(await open(), 1);
    // A running one plans its next run itself; an extra row would make “run now” start it twice.
    await db.run(`UPDATE jobs SET status = 'running', locked_by = 'x', deadline_at = now() + interval '1 minute'
                   WHERE type = 'cleanup'`);
    await jobState.planMissing();
    assert.equal(await open(), 0);
    await db.run(`DELETE FROM jobs WHERE dedupe_key LIKE 'plan:%'`);
  });
});
