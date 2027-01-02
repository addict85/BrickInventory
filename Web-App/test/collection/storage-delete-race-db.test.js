/**
 * A storage location is not deleted under something that is being put there at the same moment: the reference is
 * SET NULL, so the deletion would silently empty the assignment that was just saved.
 *
 * Counter-check (as a patch in test-counterchecks/):
 *   A  deleteStorage() reads the location without locking it → red: “a part put there while the place is deleted”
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

test('deleting a storage location', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  const uid = (
    await db.get(`INSERT INTO users (username, password_hash, is_active) VALUES ($1, 'x', true) RETURNING id`, [
      `storage_race_${process.pid}`,
    ])
  ).id;
  const { storageLocations } = S.testServices();
  /** @param {string} name */
  const place = async name => (await S.asAccount(uid, () => storageLocations.createStorage(uid, name))).location.id;
  /** @param {number} id */
  const remove = id => S.asAccount(uid, () => storageLocations.deleteStorage(uid, id));

  await t.test('a part put there while the place is deleted stays there', async () => {
    const id = await place('Box 1');
    await db.run(`INSERT INTO parts (user_id, part_number, color_id, source) VALUES ($1, 'srp', 5, 'manual')`, [uid]);
    // A connection of its own: the deletion must not count as part of this transaction.
    const other = await db.pool.connect();
    await other.query('BEGIN');
    await other.query(`UPDATE parts SET storage_id = $2 WHERE user_id = $1 AND part_number = 'srp'`, [uid, id]);
    const deletion = remove(id).then(
      () => 'deleted',
      (/** @type {any} */ e) => e.code,
    );
    await until(async () =>
      db.get(`SELECT 1 AS waits FROM pg_locks WHERE NOT granted AND locktype = 'transactionid'
                 AND pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())`),
    );
    await other.query('COMMIT');
    other.release();
    assert.equal(await deletion, 'storage_in_use');
    const part = await db.get(`SELECT storage_id FROM parts WHERE user_id = $1 AND part_number = 'srp'`, [uid]);
    assert.equal(part.storage_id, id);
  });

  await t.test('an empty place goes, an unknown one is named', async () => {
    const id = await place('Box 2');
    await remove(id);
    await assert.rejects(remove(id), (/** @type {any} */ e) => e.code === 'storage_unknown');
  });
});
