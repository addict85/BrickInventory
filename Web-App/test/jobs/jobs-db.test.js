/**
 * The job table (migration 0066, src/jobQueue/jobs.ts, jobs/jobWorker.ts):
 * a job survives the end of its process, an error is retried
 * and ends as 'fehler' after the last attempt, and two workers never
 * execute the same job.
 *
 * Counter-checks (measured on 29.10.2026):
 *   A  in belegeAuftrag only `status = 'pending'` instead of `IN ('pending', 'running')`
 *      → red: “an orphaned job is settled after its deadline”
 *   B  in fehlgeschlagen always 'fehler' instead of 'offen' → red: “an error is
 *      retried”
 *   C  `FOR UPDATE SKIP LOCKED` removed from belegeAuftrag → red: “two workers,
 *      every job exactly once” (jobs executed twice)
 *   D  the PDF job without a handler (EDITOR.pdf removed) → red: “a
 *      PDF job is created in the worker” (status stayed running)
 *
 * Since migration 0082 (measured on 30.10.2026):
 *   E  in belegeAuftrag the condition on job_pauses removed → red: “a paused kind waits, an exclusive one runs alone”
 *   F  in belegeAuftrag the condition for exclusive kinds removed → red:
 *      the same test (two at once)
 *   G  in verschoben() always count the attempts → red: “postponing
 *      only counts when it should”
 *   H  followUpPlan() empty in the worker → red: “after a scheduled run
 *      the next one is pending”
 *   I  in erledigt() the condition `status = 'running'` removed → red: “an
 *      aborted job stays aborted”
 * Since 08.12.2026 (measured):
 *   J  done() ignoring forgetWhenDone → red: “a quiet scheduled run leaves only its next plan”
 *   K  enqueue() and enqueueOwn() waking the worker without a new job → red: “only a new job wakes …” (4 signals
 *      instead of 2)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testAccess, asAccount } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const { Client } = require('pg');
const { JOB_CHANNEL } = _req('src/jobQueue/repository/jobs.js');
const { sleep, until } = require('../helpers/time');

test('job table', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const A = Object.assign({}, _req('src/jobQueue/jobs.js'), {
    ..._req('src/jobQueue/service.js'),
    ...require('../helpers/sources').testArea('jobQueue').jobs,
  });
  const { createWorker } = _req('jobs/jobWorker.js');
  // Only rows of this test: an own kind that no other worker knows.
  const KIND = `test-${process.pid}`;
  const MARK = `test-${process.pid}`;
  // A test kind needs a schema for its payload like any other.
  // … and a row in job_types (0109).
  for (const type of [KIND, `${KIND}-ex`]) {
    require('../helpers/sources')
      .testServices()
      .jobQueue.registerKind({ kind: type, payload: require('zod').looseObject({}), run: async () => {} });
    await db.run('INSERT INTO job_types (type) VALUES ($1) ON CONFLICT DO NOTHING', [type]);
  }
  const clear = () => db.run(`DELETE FROM jobs WHERE payload->>'mark' = $1`, [MARK]);
  /** @param {string} id */
  const row = id =>
    db.get('SELECT status, attempts, error_message, due_at > NOW() AS subsequent FROM jobs WHERE id=$1', [id]);
  await clear();

  try {
    await t.test('an orphaned job is settled after its deadline', async () => {
      const id = await A.enqueue(KIND, { mark: MARK, n: 1 });
      // A process occupies it with a deadline of one second and then ends.
      const tot = await A.claimJob([KIND], 1);
      assert.equal(tot.id, id);
      /** @type {number[]} */
      const done = [];
      const w = createWorker(
        require('../helpers/sources').testServices().jobQueue,
        {
          [KIND]: {
            run: async (/** @type {{ n: number }} */ n) => {
              done.push(n.n);
            },
          },
        },
        { deadlineSec: 60 },
      );
      assert.equal(await w.processOne(), false, 'before the deadline expires it still belongs to the other one');
      // The dead process's deadline expires; then the second one takes it.
      assert.ok(await until(() => w.processOne(), 5000), 'after the deadline expires the worker takes over');
      assert.deepEqual(done, [1]);
      assert.equal((await row(id)).status, 'done');
      assert.equal((await row(id)).attempts, 2);
    });

    await t.test('an error is retried and ends after the last attempt', async () => {
      await clear();
      let mal = 0;
      /** @type {string[]} */
      const abandoned = [];
      const w = createWorker(require('../helpers/sources').testServices().jobQueue, {
        [KIND]: {
          run: async (/** @type {{ immer?: boolean }} */ n) => {
            mal++;
            if (n.immer || mal === 1) throw new Error('Quelle weg');
          },
          givenUp: async (/** @type {unknown} */ _n, /** @type {string} */ error_message) => {
            abandoned.push(error_message);
          },
        },
      });
      const id = await A.enqueue(KIND, { mark: MARK }, { maxAttempts: 3 });
      assert.equal(await w.processOne(), true);
      const afterError = await row(id);
      assert.equal(afterError.status, 'pending', 'an error is retried');
      assert.equal(afterError.error_message, 'Quelle weg');
      assert.equal(afterError.subsequent, true, 'with a waiting time, not immediately');
      assert.equal(await w.processOne(), false);
      await db.run('UPDATE jobs SET due_at = NOW() WHERE id=$1', [id]);
      assert.equal(await w.processOne(), true);
      assert.equal((await row(id)).status, 'done');

      const id2 = await A.enqueue(KIND, { mark: MARK, immer: true }, { maxAttempts: 2 });
      await w.processOne();
      await db.run('UPDATE jobs SET due_at = NOW() WHERE id=$1', [id2]);
      await w.processOne();
      assert.equal((await row(id2)).status, 'error');
      assert.deepEqual(abandoned, ['Quelle weg'], 'given up exactly once, after the last attempt');
    });

    await t.test('the same key is open only once', async () => {
      await clear();
      const a = await A.enqueue(KIND, { mark: MARK }, { key: `${MARK}:s` });
      const b = await A.enqueue(KIND, { mark: MARK }, { key: `${MARK}:s` });
      assert.ok(a);
      assert.equal(b, null);
    });

    await t.test('only a new job wakes the worker, one already open does not', async () => {
      await clear();
      const name = `wake_${process.pid}`;
      const { id: userId } = await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [
        name,
      ]);
      const c = new Client({ connectionString: process.env.TEST_DB_SU_URL || process.env.DATABASE_URL });
      await c.connect();
      try {
        /** @type {(string | undefined)[]} */
        const signals = [];
        c.on('notification', (/** @type {import('pg').Notification} */ m) => signals.push(m.payload));
        await c.query(`LISTEN ${JOB_CHANNEL}`);
        const mine = () => signals.filter(p => p === KIND).length;
        await A.enqueue(KIND, { mark: MARK }, { key: `${MARK}:w` });
        await A.enqueue(KIND, { mark: MARK }, { key: `${MARK}:w` });
        await asAccount(userId, async () => {
          await A.enqueueOwn(KIND, { mark: MARK }, { key: `${MARK}:o`, userId });
          await A.enqueueOwn(KIND, { mark: MARK }, { key: `${MARK}:o`, userId });
        });
        // Signals arrive in the order of their COMMITs: once the last one is here, the earlier ones are too.
        await db.run('SELECT pg_notify($1, $2)', [JOB_CHANNEL, 'end']);
        assert.ok(await until(() => signals.includes('end'), 5000));
        assert.equal(mine(), 2, 'one signal per job filed');
      } finally {
        await c.end();
        await clear();
        await db.run('DELETE FROM users WHERE id = $1', [userId]);
      }
    });

    await t.test('two workers, every job exactly once', async () => {
      await clear();
      const N = 40;
      for (let i = 0; i < N; i++) await A.enqueue(KIND, { mark: MARK, n: i });
      /** @type {number[]} */
      const runs = [];
      const handlers = {
        [KIND]: {
          run: async (/** @type {{ n: number }} */ n) => {
            runs.push(n.n);
            await sleep(15);
          },
        },
      };
      const w1 = createWorker(require('../helpers/sources').testServices().jobQueue, handlers, {
        parallel: 4,
        tickMs: 20,
      });
      const w2 = createWorker(require('../helpers/sources').testServices().jobQueue, handlers, {
        parallel: 4,
        tickMs: 20,
      });
      w1.launch();
      w2.launch();
      for (let i = 0; i < 200; i++) {
        const open = await db.get(
          `SELECT COUNT(*)::int AS n FROM jobs WHERE payload->>'mark' = $1 AND status <> 'done'`,
          [MARK],
        );
        if (open.n === 0 && w1.running() === 0 && w2.running() === 0) break;
        await sleep(25);
      }
      await w1.stop(0);
      await w2.stop(0);
      const twice = runs.filter((n, i) => runs.indexOf(n) !== i);
      assert.deepEqual(twice, [], 'Jobs executed twice');
      assert.equal(new Set(runs).size, N);
    });
    await t.test('a paused kind waits, an exclusive one runs alone', async () => {
      await clear();
      const EX = `${KIND}-ex`;
      for (let i = 0; i < 3; i++) await A.enqueue(EX, { mark: MARK, n: i });
      await db.run('DELETE FROM job_pauses WHERE type = $1', [EX]);
      await A.pauseKind(EX, new Date(Date.now() + 60_000), 'Test');
      assert.equal(await A.claimJob([EX], 60, 'x', [EX]), null, 'claimed despite the pause');
      await A.endPause(EX);
      let simultaneous = 0,
        atMost = 0;
      const w = createWorker(
        require('../helpers/sources').testServices().jobQueue,
        {
          [EX]: {
            exclusive: true,
            run: async () => {
              atMost = Math.max(atMost, ++simultaneous);
              await sleep(60);
              simultaneous--;
            },
          },
        },
        { parallel: 3, tickMs: 20 },
      );
      w.launch();
      for (let i = 0; i < 100; i++) {
        const open = await db.get(`SELECT COUNT(*)::int AS n FROM jobs WHERE type = $1 AND status <> 'done'`, [EX]);
        if (open.n === 0 && w.running() === 0) break;
        await sleep(25);
      }
      await w.stop(0);
      assert.equal(atMost, 1, `${atMost} exclusive jobs ran at the same time`);
      await db.run('DELETE FROM jobs WHERE type = $1', [EX]);
    });

    await t.test('postponing only counts when it should', async () => {
      await clear();
      const { JobMove } = _req('src/jobQueue/index.js');
      let counted = false;
      const w = createWorker(require('../helpers/sources').testServices().jobQueue, {
        [KIND]: {
          run: async () => {
            throw new JobMove(new Date(Date.now() + 3_600_000), 'gedrosselt', counted);
          },
        },
      });
      const id = await A.enqueue(KIND, { mark: MARK }, { maxAttempts: 2 });
      await w.processOne();
      let entry = await row(id);
      assert.deepEqual(
        [entry.status, entry.attempts, entry.error_message, entry.subsequent],
        ['pending', 0, 'gedrosselt', true],
      );
      counted = true;
      for (let i = 0; i < 2; i++) {
        await db.run('UPDATE jobs SET due_at = NOW() WHERE id=$1', [id]);
        await w.processOne();
      }
      entry = await row(id);
      assert.deepEqual([entry.status, entry.attempts], ['error', 2], 'counted postponements end after max_attempts');
    });

    await t.test('an aborted job stays aborted', async () => {
      await clear();
      /** @type {boolean | null} */
      let alive = null;
      // Without fixed waits: the handler reports that it is running, and
      // only asks for its heartbeat after the abort.
      let running = () => {},
        aborted = () => {};
      const started_at = new Promise(r => {
        running = () => r(null);
      });
      const afterAbort = new Promise(r => {
        aborted = () => r(null);
      });
      const w = createWorker(require('../helpers/sources').testServices().jobQueue, {
        [KIND]: {
          run: async (/** @type {unknown} */ _n, /** @type {{ heartbeat: () => Promise<boolean> }} */ k) => {
            running();
            await afterAbort;
            alive = await k.heartbeat();
          },
        },
      });
      const id = await A.enqueue(KIND, { mark: MARK });
      const run = w.processOne();
      await started_at;
      assert.ok(await A.abortJob(id), 'a running job can be cancelled');
      aborted();
      await run;
      assert.equal(alive, false, 'the handler learns about the cancellation');
      assert.equal((await row(id)).status, 'cancelled');
      assert.equal(await A.repeat(id), true);
      assert.equal((await row(id)).status, 'pending', 'retrying schedules it anew');
    });

    await t.test('after a scheduled run the next one is pending', async () => {
      const Z = _req('src/jobQueue/state/schedule.js');
      await db.run(`DELETE FROM jobs WHERE type = 'cleanup'`);
      await Z.planAll();
      await Z.planAll();
      const plans = await db.all(`SELECT due_at FROM jobs WHERE dedupe_key = 'plan:cleanup' AND status = 'pending'`);
      assert.equal(plans.length, 1, 'planeAll creates exactly one schedule per kind');
      assert.ok(new Date(plans[0].due_at) > new Date(Date.now() + 55 * 60_000), 'hourly means in one hour');
      assert.equal(await Z.advanceSchedule('cleanup'), true);
      let lief = 0;
      const w = createWorker(require('../helpers/sources').testServices().jobQueue, {
        cleanup: {
          run: async () => {
            lief++;
          },
        },
      });
      assert.equal(await w.processOne(), true);
      assert.equal(lief, 1);
      const afterwards = await db.all(`SELECT status, due_at FROM jobs WHERE dedupe_key = 'plan:cleanup' ORDER BY id`);
      assert.deepEqual(
        afterwards.map(row => row.status),
        ['done', 'pending'],
        'no follow-up schedule entered',
      );
      assert.ok(new Date(afterwards[1].due_at) > new Date(Date.now() + 55 * 60_000));
      await db.run(`DELETE FROM jobs WHERE type = 'cleanup'`);
    });

    await t.test('a quiet scheduled run leaves only its next plan', async () => {
      const Z = _req('src/jobQueue/state/schedule.js');
      await db.run(`DELETE FROM jobs WHERE type = 'sign_in_notices'`);
      await Z.planAll();
      assert.equal(await Z.advanceSchedule('sign_in_notices'), true);
      const w = createWorker(require('../helpers/sources').testServices().jobQueue, {
        sign_in_notices: { run: async () => {} },
      });
      assert.equal(await w.processOne(), true);
      const left = await db.all(`SELECT status FROM jobs WHERE type = 'sign_in_notices' ORDER BY id`);
      assert.deepEqual(
        left.map(row => row.status),
        ['pending'],
        'the finished run is gone, the next one is planned',
      );
      await db.run(`DELETE FROM jobs WHERE type = 'sign_in_notices'`);
    });

    await t.test('a PDF job is created in the worker', async () => {
      const NAME = `auftrag-pdf-${process.pid}`;
      await db.run('DELETE FROM users WHERE username=$1', [NAME]);
      const uid = (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [NAME])).id;
      const pdfA = _req('src/instructions/pdf/pdfJobs.js');
      const jobId = _req('src/instructions/pdf/pdfJobs.js').newJobId(Date.now());
      const worker = _req('jobs/startJobs.js').startJobWorker(require('../helpers/sources').testServices(), {
        kinds: ['pdf'],
        tickMs: 50,
      });
      try {
        await A.enqueue(
          'pdf',
          {
            job_id: jobId,
            user_id: uid,
            sets: [],
            parts: [{ part_number: '3001', part_name: 'Stein', color_name: 'Rot', quantity: 2 }],
          },
          { userId: uid, key: pdfA.pdfKey(jobId) },
        );
        let state;
        for (let i = 0; i < 200; i++) {
          // Like the route: in the request's account, under row security.
          state = await asAccount(uid, () => pdfA.readJob(jobId, uid));
          if (state?.status !== 'running') break;
          await sleep(25);
        }
        assert.equal(state?.status, 'done', JSON.stringify(state));
        const file = pdfA.pdfFilePath(jobId);
        assert.equal(require('node:fs').readFileSync(file).subarray(0, 5).toString(), '%PDF-');
        require('node:fs').rmSync(file, { force: true });
      } finally {
        await worker.stop();
        await db.run('DELETE FROM users WHERE id=$1', [uid]);
      }
    });
  } finally {
    await clear();
    await testAccess().notification.close();
    await db.pool.end().catch(() => {});
  }
});
