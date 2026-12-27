/**
 * The CSV import as a job: it decides only for its own calls
 * that the follow-up work per set is skipped, and it resumes after a restart.
 *
 * No process-wide counter of running imports: with it the follow-up work
 * would be skipped for EVERY account in the process as long as any import runs.
 *
 * Counter-checks (measured on 29.10.2026):
 *   A  the counter rebuilt (globalThis.__importe up and down again in runCsvImportFrom,
 *      acquireSet() only enqueues at 0) → red: “a
 *      set of another account gets its follow-up work during the import”
 *   B  setImportProgress() only for status 'running' → red: “an interrupted import continues” (the run marked as orphaned stood still)
 *   C  in runCsvImportFrom `stand.current` not respected → red: “an interrupted import continues” (r2 was booked a second time)
 *   C' (13.11.2026) C repeated with real adding and provided Rebrickable
 *      → red: “an interrupted import continues” (91002-1 a second time)
 *   C" (14.11.2026) C, since adding no longer asks the network: the import is stuck at
 *      the held lock per set number → red: “an interrupted import continues”
 *   D  (13.11.2026) in the worker the job without its account (runAsJobAccount with
 *      asRequest({})) → red: both subtests (the import does not see its state)
 *
 * As in production: the code under test queries as runtime role in the account (asAccount,
 * the worker via runAsJobAccount), the owner writes the test data.
 *
 * Rebrickable and the image fetch are provided at the wiring (testSources,
 * testImageWorker); adding runs for real.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

// The import stops at the first set at the lock per set number as long as the test holds it.
let letGo = () => {};

const {
  buildAndRequire,
  testData,
  testAccess,
  asAccount,
  testSources,
  testImageWorker,
} = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const { sleep } = require('../helpers/time');

test('CSV import as a job', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  // Adding asks no network; provided only so that a return to it would show.
  testSources(t, {
    fetchSet: async () => {
      throw new Error('Network during capture');
    },
  });
  const { lockForTransaction } = _req('db/txLock.js');
  const { LOCKS } = _req('src/infra/lockNamespaces.js');
  /** The lock acquireSet() takes per set number; held until letGo(). */
  const lock = { done: Promise.resolve() };
  const holdLock = (/** @type {string} */ sn) =>
    /** @type {Promise<void>} */ (
      new Promise(held => {
        lock.done = db.transaction(async (/** @type {any} */ tx) => {
          await lockForTransaction(tx, LOCKS.SET_ADD, sn);
          await new Promise(r => {
            letGo = () => r(undefined);
            held(undefined);
          });
        });
      })
    );
  testImageWorker(t, { loadSetImage: async () => /** @type {null} */ (null) });

  const dedupe_key = ['rebrickable_api_key', 'brickset_api_key', 'bricklink_consumer_key'];
  const prior = await db.all('SELECT key, value FROM global_settings WHERE key = ANY($1)', [dedupe_key]);
  await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [dedupe_key]);
  /** @param {string} name */
  const account = async name => {
    await db.run('DELETE FROM users WHERE username=$1', [name]);
    return (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [name])).id;
  };
  const a = await account(`csvauftrag-a-${process.pid}`);
  const b = await account(`csvauftrag-b-${process.pid}`);
  const { enqueue } = Object.assign({}, _req('src/jobQueue/jobs.js'), {
    ..._req('src/jobQueue/service.js'),
    ...require('../helpers/sources').testArea('jobQueue').jobs,
  });
  const { jobSet } = _req('src/jobQueue/tracking/importJob.js');
  const worker = _req('jobs/startJobs.js').startJobWorker(require('../helpers/sources').testServices(), {
    kinds: ['csv_import'],
    tickMs: 50,
  });
  /** @param {number} uid */
  const rework = uid =>
    db.all(
      `SELECT payload->>'set_number' AS sn, payload->>'kind' AS type FROM jobs
      WHERE type = 'rework' AND user_id = $1 ORDER BY id`,
      [uid],
    );
  const state = () => db.get('SELECT status, done, results, current FROM import_status WHERE user_id=$1', [a]);
  /** @param {number} uid @param {string[]} numbers */
  const booked = (uid, numbers) =>
    db
      .all('SELECT set_number FROM sets WHERE user_id = $1 AND set_number = ANY($2) ORDER BY set_number', [
        uid,
        numbers,
      ])
      .then(row => row.map(x => x.set_number));
  const untilDone = async () => {
    for (let i = 0; i < 200; i++) {
      const s = await state();
      if (s?.status === 'done') return s;
      await sleep(25);
    }
    return state();
  };

  try {
    await t.test('a set of another account gets its follow-up work during the import', async () => {
      await holdLock('76001-1');
      const run = `lauf-${process.pid}-1`;
      const rows = [
        {
          sn: '76001-1',
          qty: 1,
          purchasePrice: /** @type {null} */ (null),
          condition: /** @type {null} */ (null),
          acquiredAt: /** @type {null} */ (null),
        },
      ];
      await asAccount(a, () =>
        jobSet(a, {
          status: 'running',
          total: 1,
          done: 0,
          current: null,
          results: '[]',
          error: null,
          run_id: run,
        }),
      );
      await enqueue('csv_import', { user_id: a, run: run, rows }, { userId: a });
      for (let i = 0; i < 100 && (await state())?.current !== '76001-1'; i++) await sleep(20);
      assert.equal((await state())?.current, '76001-1', 'the import is stuck in the first set');

      const SN = `7${process.pid % 10000}-1`;
      const r = await asAccount(b, () =>
        require('../helpers/sources')
          .areaPage('sets')
          .acquireSet({ requester: b, setNumber: SN, quantity: 1, kaufpreis: 10, condition: 'N' }),
      );
      assert.equal(r.action, 'added');
      assert.deepEqual(await rework(b), [{ sn: SN, type: 'ergaenzen' }]);

      letGo();
      await lock.done;
      assert.equal((await untilDone()).status, 'done');
      assert.deepEqual(
        await rework(a),
        [{ sn: '76001-1', type: 'csv' }],
        'the import schedules its follow-up work itself',
      );
    });

    await t.test('an interrupted import continues', async () => {
      const run = `lauf-${process.pid}-2`;
      const [r1, r2, r3] = ['91001-1', '91002-1', '91003-1'];
      const rows = [r1, r2, r3].map(sn => ({
        sn,
        qty: 1,
        purchasePrice: /** @type {null} */ (null),
        condition: /** @type {null} */ (null),
        acquiredAt: /** @type {null} */ (null),
      }));
      // This is how it looks after a crash in the middle of r2: jobGet() has marked the run
      // as orphaned, the job stands at 'laeuft' with an expired deadline.
      await asAccount(a, () =>
        jobSet(a, {
          status: 'error',
          total: 3,
          done: 1,
          current: r2,
          error: 'unterbrochen',
          results: JSON.stringify([{ set_number: r1, success: true, action: 'added' }]),
          run_id: run,
        }),
      );
      await db.run(
        `INSERT INTO jobs (type, payload, user_id, status, attempts, deadline_at)
                    VALUES ('csv_import', $1, $2, 'running', 1, NOW() - INTERVAL '1 minute')`,
        [JSON.stringify({ user_id: a, run: run, rows }), a],
      );
      const s = await untilDone();
      assert.equal(s.status, 'done');
      assert.deepEqual(await booked(a, [r1, r2, r3]), [r3], 'r1 is done, r2 uncertain — only r3 is booked');
      assert.deepEqual(
        s.results.map((/** @type {{ set_number: unknown, success: unknown, isWarning: unknown }} */ row) => [
          row.set_number,
          row.success,
          !!row.isWarning,
        ]),
        [
          [r1, true, false],
          [r2, false, true],
          [r3, true, false],
        ],
      );
    });
  } finally {
    letGo();
    await worker.stop(0);
    await testAccess().notification.close();
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[a, b]]);
    for (const row of prior)
      await db.run('INSERT INTO global_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [
        row.key,
        row.value,
      ]);
    await db.pool.end().catch(() => {});
  }
});
