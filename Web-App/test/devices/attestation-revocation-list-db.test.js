/**
 * Google's revocation list arrives as a scheduled job in run_state; the fetch is
 * provided via the external sources (testSources), no network. An unreadable response
 * or a network error leaves the last good list in place.
 *
 * Counter-checks (measured 14.11.2026):
 *   A  in jobs/startJobs.ts the handler `revocation_list` renamed → red:
 *      “the scheduled job stores the list …” and “an unreadable response …”
 *   B  in loadRevocationList() (src/catalog) store the raw text first, then read → red: “an
 *      unreadable response …” (and “the scheduled job …”: no serial numbers)
 *   C  ZEITPLAENE.widerrufsliste removed → red: “… and schedules the next run”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testSources, testServices, testAccess } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { until } = require('../helpers/time');
const db = testData();

const EXCERPT = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'attestation-status-excerpt.json'));
const saved = async () => {
  const row = await db.get("SELECT value FROM run_state WHERE key = 'attestation_widerruf'");
  return row ? JSON.parse(row.value) : null;
};

test('revocation list as a job', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(async () => {
    await testAccess().notification.close();
    await db.pool.end().catch(() => {});
  });
  await db.run("DELETE FROM run_state WHERE key = 'attestation_widerruf'");
  await db.run("DELETE FROM jobs WHERE type = 'revocation_list'");
  let response = async () => EXCERPT;
  /** @type {AbortSignal[]} */
  const fetches = [];
  testSources(t, {
    revocationListFetch: async (/** @type {AbortSignal} */ signal) => {
      fetches.push(signal);
      return response();
    },
  });
  const d = testServices();

  await t.test('the scheduled job stores the list and schedules the next run', async () => {
    await d.jobState.advanceSchedule('revocation_list', 0);
    const worker = _req('jobs/startJobs.js').startJobWorker(d, { kinds: ['revocation_list'], tickMs: 50 });
    const planRow = () =>
      db.get(
        `SELECT EXTRACT(EPOCH FROM due_at - NOW())::int AS in_sek FROM jobs
          WHERE dedupe_key = 'plan:revocation_list' AND status = 'pending'`,
      );
    // The worker plans the next run after storing the list; stopped right after the store,
    // the old plan row (due now) can still be the pending one.
    try {
      await until(async () => (await saved()) !== null, 10_000);
      await until(async () => (await planRow())?.in_sek > 60, 10_000);
    } finally {
      await worker.stop(0);
    }
    const l = await saved();
    assert.equal(l.nummern.length, 5);
    assert.ok(l.nummern.includes('c35747a084470c3135aeefe2b8d40cd6'));
    assert.ok(Math.abs(Date.now() - new Date(l.state).getTime()) < 60_000);
    assert.ok(fetches[0] instanceof AbortSignal, 'The fetch gets the signal of the job');
    const plan = await planRow();
    assert.ok(plan?.in_sek > 5 * 3600 && plan.in_sek <= 6 * 3600, `next run in ${plan?.in_sek} s`);
  });

  await t.test('an unreadable response or a network error leaves the last good list in place', async () => {
    const prior = await saved();
    const run = () =>
      _req('jobs/startJobs.js').handlers(d).revocation_list.run({}, { signal: new AbortController().signal });
    for (const broken of ['<html>Wartung</html>', '{"entries": {"zz": {"status": "REVOKED"}}}', '{}']) {
      response = async () => Buffer.from(broken);
      await assert.rejects(run(), broken);
      assert.deepEqual(await saved(), prior, broken);
    }
    response = async () => {
      throw new Error('ECONNRESET');
    };
    await assert.rejects(run(), /ECONNRESET/);
    assert.deepEqual(await saved(), prior);
  });
});
