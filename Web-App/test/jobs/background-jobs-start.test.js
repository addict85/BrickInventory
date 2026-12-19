/**
 * The start of the job process registers every background job as a job.
 *
 * Counter-checks (measured on 30.10.2026):
 *   A  in startJobs() `advanceSchedule('csv_sync', …)` removed → red: “every scheduled kind has an appointment” (the catalog was only due at 03:00).
 *      Removing `planeAll()` alone stays green: today the start pulls forward
 *      every scheduled kind and creates it in the process; planeAll() covers a
 *      future kind that is not pulled forward.
 *   B  in startJobs() the loop over FOLLOWUP_RUNS removed → red: “every follow-up run is queued once”
 *   C  startJobWorker() removed from startJobs() → red: “the worker starts”
 *   D  (05.11.2026) the heartbeat written without looking at the worker →
 *      red: “the sign of life follows the worker” (it came even without a worker)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

let workerStarted = 0;
const realRequire = Module.prototype.require;
Module.prototype.require = function (/** @type {string} */ name, ...rest) {
  const m = realRequire.call(this, name, ...rest);
  if (typeof name === 'string' && /jobs[/\\]startJobs(\.js)?$/.test(name))
    return {
      ...m,
      startJobWorker: () => {
        workerStarted++;
        return { lastRound: () => performance.now(), stop: async () => {} };
      },
    };
  return m;
};

const { buildAndRequire, testData, testAccess } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const { sleep } = require('../helpers/time');

test('starting the job process queues everything as a job', { concurrency: 1 }, async t => {
  const db = testData();
  /** What startJobs returns: the test holds it like server.ts. @type {{ worker: unknown }[]} */
  const runs = [];
  t.after(async () => {
    for (const run of runs)
      await _req('startup/jobsProcess.js').stopJobs(require('../helpers/sources').testServices(), run);
    await testAccess()
      .notification.close()
      .catch(() => {});
    await db.pool.end().catch(() => {});
    Module.prototype.require = realRequire;
  });
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }
  await db.run('DELETE FROM jobs');
  runs.push(await _req('startup/jobsProcess.js').startJobs(require('../helpers/sources').testServices()));

  const lines = await db.all(`SELECT type, dedupe_key, payload, EXTRACT(EPOCH FROM due_at - NOW())::int AS in_sek
                                 FROM jobs WHERE status = 'pending'`);
  /** @param {string} type */
  const plan = type => lines.find(row => row.dedupe_key === `plan:${type}`);

  await t.test('every scheduled kind has an appointment', () => {
    for (const { kind } of require('../helpers/sources')
      .testServices()
      .jobQueue.registeredKinds()
      .filter((/** @type {{ schedule: unknown }} */ a) => a.schedule))
      assert.ok(plan(kind), `no schedule for ${kind}; present are: ${lines.map(row => row.dedupe_key).join(', ')}`);
    assert.ok(
      plan('csv_sync').in_sek <= 0 && plan('csv_sync').payload.onStart,
      'the catalog is checked right at startup',
    );
    assert.ok(plan('prices').in_sek <= 30, 'the price job runs 30 s after startup');
    assert.ok(
      lines.some(row => row.type === 'exchange_rates'),
      'no exchange-rate job',
    );
  });

  await t.test('every follow-up run is queued once', async () => {
    const { FOLLOWUP_RUNS } = _req('src/management/startFollowUpRuns.js');
    for (const step of Object.keys(FOLLOWUP_RUNS))
      assert.ok(
        lines.some(row => row.dedupe_key === `followup:${step}`),
        `Follow-up ${step} is missing`,
      );
    runs.push(await _req('startup/jobsProcess.js').startJobs(require('../helpers/sources').testServices()));
    const twice = await db.get(`SELECT COUNT(*)::int AS n FROM jobs WHERE status = 'pending'
                                    GROUP BY dedupe_key HAVING COUNT(*) > 1 LIMIT 1`);
    assert.equal(twice, undefined, 'a second start creates schedules twice');
  });

  await t.test('the worker starts', () => {
    assert.ok(workerStarted >= 1);
  });

  await t.test('the sign of life follows the worker', async () => {
    const jp = _req('startup/jobsProcess.js');
    const { readState, deleteState } = require('../helpers/sources').testArea('jobQueue').runState;
    for (let i = 0; i < 50 && !(await readState(jp.HEARTBEAT_KEY)); i++) await sleep(20);
    assert.ok(await readState(jp.HEARTBEAT_KEY), 'the heartbeat is missing after startup');
    for (const run of runs) await jp.stopJobs(require('../helpers/sources').testServices(), run);
    await deleteState(jp.HEARTBEAT_KEY);
    await jp.renewHeartbeat(require('../helpers/sources').testServices(), runs[0].worker);
    assert.equal(await readState(jp.HEARTBEAT_KEY), null, 'no heartbeat without a worker');
  });
});
