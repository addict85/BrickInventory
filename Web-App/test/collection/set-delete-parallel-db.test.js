/**
 * Deleting a set while something else happens to it: two deletes at once leave ONE trash entry, and a purchase
 * booked while the delete waits is in the trash with the set instead of being lost. The purchase side is played
 * by an own connection that holds the inventory lock every booking takes, so the order is fixed.
 *
 * Counter-checks (each alone):
 *   A  deleteSet() without `locks` → red: “a purchase booked meanwhile …” (the purchase is not in the trash)
 *   B  additionally lockedOwnersOfSet() without FOR UPDATE → red: “deletes at once …” (several entries)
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
const { until } = require('../helpers/time');
const { holdsSet } = require('../helpers/inventory');
const { LOCKS } = _req('src/infra/lockNamespaces.js');
const db = testData();

test('deleting a set in parallel', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const uid = (
    await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [`del-par-${process.pid}`])
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id=$1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const remove = (/** @type {string} */ sn) => fetch(`${base}/api/v2/sets/${sn}`, { method: 'DELETE' });
  const trash = (/** @type {string} */ sn) =>
    db.all('SELECT rows FROM trash WHERE user_id=$1 AND number=$2', [uid, sn]);

  await t.test('deletes at once leave one trash entry', async () => {
    for (let i = 0; i < 6; i++) {
      const sn = `${70000 + i}-1`;
      await holdsSet(db, uid, sn, 1, { price: 100 });
      const answers = await Promise.all([remove(sn), remove(sn), remove(sn)]);
      assert.deepEqual(answers.map(r => r.status).sort(), [200, 404, 404]);
      assert.equal((await trash(sn)).length, 1, `${sn} is in the trash more than once`);
    }
  });

  await t.test('a purchase booked meanwhile goes into the trash with the set', async () => {
    const sn = '71000-1';
    await holdsSet(db, uid, sn, 1, { price: 100 });
    const other = await db.pool.connect();
    let answer;
    try {
      await other.query('BEGIN');
      await other.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [LOCKS.INVENTORY, `${uid}|${sn}`]);
      await other.query(
        `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, created_at)
         VALUES ($1, $2, 1, 42, 'U', '2026-02-01')`,
        [uid, sn],
      );
      let done = false;
      answer = remove(sn).finally(() => {
        done = true;
      });
      const waiting = async () =>
        (
          await db.get(
            `SELECT COUNT(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted AND classid=$1::oid
               AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`,
            [LOCKS.INVENTORY],
          )
        ).n > 0;
      await until(async () => done || (await waiting()));
      await other.query('COMMIT');
    } finally {
      other.release();
    }
    assert.equal((await answer).status, 200);
    const [entry] = await trash(sn);
    const prices = entry.rows.set_acquisitions.map((/** @type {{ purchase_price: number }} */ a) =>
      Number(a.purchase_price),
    );
    assert.deepEqual(prices.sort(), [100, 42]);
  });
});
