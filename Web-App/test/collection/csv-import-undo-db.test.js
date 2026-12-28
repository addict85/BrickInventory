/**
 * «Import rückgängig» takes back exactly what the account's last CSV import run booked: a set the run
 * created goes to the trash whole, a set that was there before loses only the imported copies (also when
 * the import topped up a purchase of the same day), and a second undo is refused.
 *
 * Counter-checks (17.12.2026, intended):
 *   A  bookEntry() without journalBooking() → red: “the run is taken back” (409, nothing to undo)
 *   B  undoSet() always withdrawing instead of trashing created sets → red: “the run is taken back”
 *      (the created set stays as a row without copies, no trash entry)
 *   C  withdrawEntry() deleting the whole row → red: “the run is taken back” (10305-1 loses the copy it
 *      had before the import)
 *   E  journalOfRun() without FOR UPDATE and undoSetCsvImport() without lockInventories() → red: “the run is
 *      taken back” (both undos answer 200)
 *   D  forgetJournal() not called after the undo → red: “a second undo is refused” (200 instead of 409)
 *
 * Adding runs for real; Rebrickable (testSources) is provided. Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testAccess, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet, quantityOf } = require('../helpers/inventory');
const { until } = require('../helpers/time');
const db = testData();

// 10305-1 is there with one copy bought on 1 June at 50: the import's row of the same day and price tops it up.
const DAY = '2026-06-01';
const FILE = `set_number,quantity,purchase_price,acquired_at\n10305-1,2,50,${DAY}\n10200-1,1,,\n10200-1,2,,\n`;

test('CSV import: undo the last run', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  testSources(t, {
    fetchSet: async () => {
      throw new Error('no network in this test');
    },
  });
  const NAME = `csvundo-${process.pid}`;
  await db.run('DELETE FROM users WHERE username=$1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [NAME])).id;
  await holdsSet(db, uid, '10305-1', 1, { price: 50, addedAt: `${DAY}T12:00:00Z` });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const worker = _req('jobs/startJobs.js').startJobWorker(require('../helpers/sources').testServices(), {
    kinds: ['csv_import'],
    tickMs: 50,
  });
  t.after(async () => {
    await worker.stop(0);
    await testAccess().notification.close();
    await db.run('DELETE FROM users WHERE id=$1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const fd = new FormData();
  fd.append('file', new Blob([FILE]), 'sets.csv');
  assert.equal((await fetch(`${base}/api/v2/sets/import/csv`, { method: 'POST', body: fd })).status, 200);
  await until(async () => {
    const s = await (await fetch(`${base}/api/v2/sets/import/csv/status`)).json();
    return s.status === 'done';
  });
  assert.equal(await quantityOf(db, uid, '10305-1'), 3, 'Precondition: topped up');
  assert.equal(await quantityOf(db, uid, '10200-1'), 3, 'Precondition: created');
  const undo = () => fetch(`${base}/api/v2/sets/import/csv/undo`, { method: 'POST' });

  await t.test('the run is taken back', async () => {
    // Twice at once: only one of the two takes something back.
    const both = await Promise.all([undo(), undo()]);
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
    const j = await /** @type {Response} */ (both.find(r => r.status === 200)).json();
    assert.deepEqual({ removed: j.sets_removed, reduced: j.sets_reduced }, { removed: 1, reduced: 1 });
    assert.equal(
      (
        await db.get('SELECT COUNT(*)::int AS n FROM set_acquisitions WHERE user_id=$1 AND set_number=$2', [
          uid,
          '10305-1',
        ])
      ).n,
      1,
      'the topped-up purchase is not one row again',
    );
    assert.equal(await quantityOf(db, uid, '10305-1'), 1, 'the copy from before the import stays');
    assert.equal(
      await db.get('SELECT 1 FROM sets WHERE user_id=$1 AND set_number=$2', [uid, '10200-1']),
      undefined,
      'the created set is still there',
    );
    const trash = await db.all('SELECT number FROM trash WHERE user_id=$1', [uid]);
    assert.deepEqual(
      trash.map((/** @type {{ number: string }} */ r) => r.number),
      ['10200-1'],
      'the created set is not in the trash',
    );
  });

  await t.test('a second undo is refused', async () => {
    const r = await undo();
    assert.equal(r.status, 409);
    assert.equal((await r.json()).code, 'import_undo_unavailable');
  });
});
