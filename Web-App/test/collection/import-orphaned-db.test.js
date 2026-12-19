/**
 * An import whose process no longer lives (restart, crash) locks
 * no further one: without a heartbeat for ORPHANED_MIN minutes it counts as
 * interrupted. Previously “running" stayed forever, and startJob
 * refused every new job until someone aborted by hand.
 *
 * Counter-check (measured on 27.10.): the UPDATE in jobGet removed → red:
 * “an orphaned job" (status stayed running, no new job).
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
const db = testData();
const { jobGet, startJob, ORPHANED_MIN } = _req('src/jobQueue/tracking/importJob.js');

const NAME = `verwaist_${process.pid}`;

test('orphaned imports', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified)
                             VALUES ($1, 'x', true, true) RETURNING id`,
      [NAME],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /** @param {number} beforeMin */
  const job = beforeMin =>
    db.run(
      `INSERT INTO import_status (user_id, status, total, done, current, updated_at)
     VALUES ($1, 'running', 10, 3, '10001-1', NOW() - make_interval(mins => $2))
     ON CONFLICT (user_id) DO UPDATE SET status = 'running', current = '10001-1', error = NULL,
       updated_at = NOW() - make_interval(mins => $2)`,
      [uid, beforeMin],
    );

  await t.test('a running job stays', async () => {
    await job(1);
    assert.equal((await jobGet(uid)).status, 'running');
    assert.equal(await startJob(uid, { total: 5 }), false, 'A second job displaces the running one');
  });

  await t.test('an orphaned job', async () => {
    await job(ORPHANED_MIN + 1);
    const state = await jobGet(uid);
    assert.equal(state.status, 'error');
    assert.match(state.error, /unterbrochen/);
    assert.equal(state.current, null);
    assert.equal(await startJob(uid, { total: 5 }), true, 'The orphaned job keeps locking');
  });
});
