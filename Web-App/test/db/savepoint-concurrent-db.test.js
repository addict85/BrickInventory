/**
 * Inner transactions are savepoints on the connection of the outer one.
 * Two concurrent ones (Promise.all): the ROLLBACK TO of one would silently take the
 * already reported work of the other with it; the second is therefore rejected.
 * Sequential and nested stays allowed. Own access from createDb().
 *
 * Counter-checks (measured 12.11.2026, each on its own):
 *   A  in innerTransaction() the check `stand.innerster !== rahmen`
 *      deleted → red: “two concurrent inner transactions: the second
 *      is rejected” (the second reported success, its row was missing after COMMIT)
 *      and “… also in a savepoint”
 *   B  `stand.innerster = rahmen` deleted in the finally → red: “sequential and
 *      nested stay allowed” (the second of the series was rejected)
 *   C  (13.11.2026) the checks openStill() deleted in database.ts → red: “a
 *      straggler does not spoil …” (25P02 in the foreign transaction); before, the
 *      file was red about every fifth time in the full run and on its own
 *   Since the transaction is passed explicitly (14.11.2026, w5-vertrag), the
 *   test opens the inner one via the access of the handle (`tx.db`), as the context `t` does; which
 *   savepoint is the innermost is told by the handle. Measured again: A, B, C → red as above.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 *
 * @superuser
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
require('../helpers/sources').buildAndRequire();
const { noDb } = require('../helpers/db');
const { sleep } = require('../helpers/time');
// The built module itself, not the facade from buildAndRequire().
const mod = require(path.join(__dirname, '..', '..', 'dist', 'db', 'database.js'));
const errors = require(path.join(__dirname, '..', '..', 'dist', 'db', 'transaction.js'));

const TABLE_NAME = `sp_gleichzeitig_${process.pid}`;

test('savepoints of a transaction', { concurrency: 1 }, async t => {
  const db = mod.createDb(mod.dbConfigFromEnvironment(require('../helpers/sources').currentConfig()));
  try {
    await db.run(`CREATE TABLE ${TABLE_NAME} (wert TEXT NOT NULL)`);
  } catch (e) {
    await db.pool.end().catch(() => {});
    noDb(t, e);
    return;
  }
  t.after(async () => {
    await db.run(`DROP TABLE IF EXISTS ${TABLE_NAME}`).catch(() => {});
    await db.pool.end();
  });
  /** @param {import('../helpers/db').TestDb} tx @param {string} w */
  const write = (tx, w) => tx.run(`INSERT INTO ${TABLE_NAME} (wert) VALUES ($1)`, [w]);
  const values = async () =>
    (await db.all(`SELECT wert FROM ${TABLE_NAME} ORDER BY wert`)).map(
      (/** @type {{ wert: unknown }} */ row) => row.wert,
    );
  /** An inner transaction via the access of the outer one (like t.transact).
   * @param {import('../helpers/db').TestTx} tx
   * @param {(inner: import('../helpers/db').TestTx) => Promise<unknown>} fn
   */
  const innerPart = (tx, fn) => tx.db.transaction(fn);
  t.beforeEach(() => db.run(`DELETE FROM ${TABLE_NAME}`));

  await t.test('two concurrent inner transactions: the second is rejected', async () => {
    /** @type {PromiseSettledResult<unknown>[]} */
    let results = [];
    await db.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await write(tx, 'aussen');
      results = await Promise.allSettled([
        innerPart(tx, async inner => {
          await write(inner, 'a');
          await sleep(50);
          throw new Error('a scheitert');
        }),
        innerPart(tx, async inner => {
          await write(inner, 'b');
        }),
      ]);
    });
    assert.equal(results[0].status, 'rejected');
    assert.equal(results[1].status, 'rejected', 'the second is rejected instead of reporting success');
    assert.ok(results[1].reason instanceof errors.ConcurrentSavepoint, String(results[1].reason));
    assert.match(results[1].reason.message, /sp_\d+ of the same transaction is still running.*one after another/);
    assert.deepEqual(await values(), ['aussen'], 'what was reported holds');
  });

  await t.test('… also in a savepoint', async () => {
    await assert.rejects(
      db.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) =>
        innerPart(tx, async inner => {
          await write(inner, 'x');
          await Promise.all([innerPart(inner, async () => sleep(20)), innerPart(inner, async () => sleep(20))]);
        }),
      ),
      errors.ConcurrentSavepoint,
    );
    assert.deepEqual(await values(), []);
  });

  await t.test('a straggler does not spoil the next transaction of its connection', async () => {
    // A pool with one connection: the next transaction surely gets the same.
    const k = mod.dbConfigFromEnvironment(require('../helpers/sources').currentConfig());
    const eng = mod.createDb({ ...k, pool: { ...k.pool, max: 1 } });
    try {
      /** @type {Promise<unknown>} */
      let stragglers = Promise.resolve();
      await assert.rejects(
        eng.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
          stragglers = tx.db.transaction(async (/** @type {import('../helpers/db').TestTx} */ inner) => {
            await sleep(80);
            await write(inner, 'nachzuegler');
          });
          stragglers.catch(() => {});
          throw new Error('aussen scheitert sofort');
        }),
        /aussen scheitert sofort/,
      );
      // The foreign transaction holds the connection until the straggler is done.
      await eng.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
        await Promise.allSettled([stragglers]);
        await write(tx, 'fremd');
      });
      await assert.rejects(stragglers, errors.TransactionEnded);
      assert.deepEqual(await values(), ['fremd']);
    } finally {
      await eng.pool.end();
    }
  });

  await t.test('sequential and nested stay allowed', async () => {
    await db.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await write(tx, '1-aussen');
      await innerPart(tx, async one => {
        await write(one, '2-eins');
        await assert.rejects(
          innerPart(one, async deep => {
            await write(deep, '3-tief');
            throw new Error('tief scheitert');
          }),
          /tief scheitert/,
        );
        await innerPart(one, async deep => write(deep, '4-tief-danach'));
      });
      await innerPart(tx, async two => write(two, '5-zwei'));
    });
    assert.deepEqual(await values(), ['1-aussen', '2-eins', '4-tief-danach', '5-zwei']);
  });

  await t.test('separate outer transactions may run concurrently', async () => {
    await Promise.all(
      ['p', 'q', 'r'].map(w =>
        db.transaction(async (/** @type {import('../helpers/db').TestTx} */ tx) => write(tx, w)),
      ),
    );
    assert.deepEqual(await values(), ['p', 'q', 'r']);
  });
});
