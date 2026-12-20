/**
 * Second line in the repository: the writing functions for acquisitions
 * change, delete and move only rows of the passed accounts, even if
 * a caller forgets the check in the write scope. Measured against the
 * real database, the functions are called directly.
 *
 * Counter-checks (measured on 08.11.2026, each on its own):
 *   A  `AND user_id = ANY($3)` removed in setEntryQuantity() → red:
 *      “quantity, price, condition and date of a foreign entry stay”
 *   B  the same in shortenEntry() → red: “a foreign manual entry
 *      can neither be shortened nor removed”
 *   C  the account condition removed in deleteEntry() (src/inventory/repository/acquisitions.ts) → red: “a
 *      foreign entry cannot be deleted from a move”
 *   D  in removeManual() `AND user_id = $2` removed on the inventory row
 *      → red: “the inventory row of a foreign account stays”
 *   E  `AND user_id = ANY(...)` removed in putEntryTogether() or
 *      setPriceEstimated() → red: “merging and estimating never touch a
 *      foreign entry” (20.12.2026)
 *   (In each case also the own side: “counter-check: with the right account
 *   the same function works” stays green.)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const erf = _req('src/inventory/repository/acquisitions.js');
const purchases = _req('src/inventory/repository/purchaseAcquisitions.js');
const manual = {
  ..._req('src/inventory/repository/manualQuantities.js'),
  ...require('../helpers/sources').testArea('inventory').manualQuantities,
};
const various = {
  ..._req('src/inventory/repository/reassign.js'),
  deleteSetEntry: (
    /** @type {import('../helpers/db').TestTx} */ tx,
    /** @type {string} */ id,
    /** @type {number[]} */ [account],
  ) => erf.deleteEntry(tx, 'set', id, account),
  deleteManualEntry: _req('src/inventory/repository/manualQuantities.js').removeEntry,
};

test('repository only writes to passed accounts', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  /** @param {string} n */
  const name = n => `zl_${process.pid}_${n}`;
  /** @param {string} n */
  const account = async n =>
    (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1,'x') RETURNING id`, [name(n)])).id;
  const own = await account('eigen');
  const foreign = await account('fremd');
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[own, foreign]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /** @param {(tx: any) => Promise<void>} fn */
  const on = fn => db.transaction(fn);

  // One set per acquisition: per day and set only one acquisition is allowed.
  let counter = 0;
  /** @param {number} uid */
  const setEntry = async uid => {
    const sn = `7519${++counter}-1`;
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [uid, sn]);
    return (
      await db.get(
        `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, currency)
     VALUES ($1,$2,3,10,'N','EUR') RETURNING id`,
        [uid, sn],
      )
    ).id;
  };
  /** @param {string} table @param {string} id */
  const read = (table, id) => db.get(`SELECT * FROM ${table} WHERE id = $1`, [id]);

  await t.test('quantity, price, condition and date of a foreign entry stay', async () => {
    const id = await setEntry(foreign);
    await on(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await erf.setEntryQuantity(tx, 'set', id, 99, [own]);
      await erf.setEntryPrice(tx, 'set', id, 1, true, [own]);
      await erf.setEntryState(tx, 'set', id, 'U', [own]);
      await erf.setEntryDate(tx, 'set', id, '2020-01-02', [own]);
    });
    const row = await read('set_acquisitions', id);
    assert.deepEqual(
      [row.quantity, Number(row.purchase_price), row.condition, row.price_estimated],
      [3, 10, 'N', false],
    );
  });

  await t.test('counter-check: with the right account the same function works', async () => {
    const id = await setEntry(foreign);
    await on(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await erf.setEntryQuantity(tx, 'set', id, 99, [own, foreign]);
      await erf.setEntryPrice(tx, 'set', id, 1, true, [foreign]);
      await erf.setEntryState(tx, 'set', id, 'U', [foreign]);
      await erf.setEntryDate(tx, 'set', id, '2020-01-02', [foreign]);
    });
    const row = await read('set_acquisitions', id);
    assert.deepEqual(
      [row.quantity, Number(row.purchase_price), row.condition, row.price_estimated],
      [99, 1, 'U', true],
    );
    assert.equal((await db.get('SELECT day::text AS t FROM set_acquisitions WHERE id = $1', [id])).t, '2020-01-02');
  });

  await t.test('a foreign manual entry can neither be shortened nor removed', async () => {
    const id = (
      await db.get(
        `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, currency) VALUES ($1,'3001',5,4,'EUR') RETURNING id`,
        [foreign],
      )
    ).id;
    await on(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await manual.shortenEntry(tx, 'part', id, 1, [own]);
      await manual.removeEntry(tx, 'part', id, [own]);
    });
    assert.equal((await read('part_acquisitions', id)).quantity, 4);
    await on((/** @type {import('../helpers/db').TestTx} */ tx) => manual.shortenEntry(tx, 'part', id, 1, [foreign]));
    assert.equal((await read('part_acquisitions', id)).quantity, 3, 'counter-check: the own account shortens');
    await on((/** @type {import('../helpers/db').TestTx} */ tx) => manual.removeEntry(tx, 'part', id, [foreign]));
    assert.equal(await read('part_acquisitions', id), undefined, 'counter-check: the own account removes');
  });

  await t.test('a foreign entry cannot be deleted from a move', async () => {
    const setId = await setEntry(foreign);
    const figId = (
      await db.get(
        `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity, currency) VALUES ($1,'fig-000001',1,'EUR') RETURNING id`,
        [foreign],
      )
    ).id;
    await on(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await various.deleteSetEntry(tx, setId, [own]);
      await various.deleteManualEntry(tx, 'fig', figId, [own]);
    });
    assert.ok(await read('set_acquisitions', setId));
    assert.ok(await read('minifig_acquisitions', figId));
    await on(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await various.deleteSetEntry(tx, setId, [foreign]);
      await various.deleteManualEntry(tx, 'fig', figId, [foreign]);
    });
    assert.equal(await read('set_acquisitions', setId), undefined, 'counter-check: the own account deletes');
    assert.equal(await read('minifig_acquisitions', figId), undefined);
  });

  await t.test('the inventory row of a foreign account stays', async () => {
    const row = (
      await db.get(
        `INSERT INTO minifigs (user_id, fig_number, source) VALUES ($1,'fig-000002','manual') RETURNING id`,
        [foreign],
      )
    ).id;
    await on((/** @type {import('../helpers/db').TestTx} */ tx) =>
      various.removeManual(tx, 'fig', own, ['fig-000002'], row),
    );
    assert.ok(await read('minifigs', row), "with the sender's account it is a foreign row");
    await on((/** @type {import('../helpers/db').TestTx} */ tx) =>
      various.removeManual(tx, 'fig', foreign, ['fig-000002'], row),
    );
    assert.equal(await read('minifigs', row), undefined, 'counter-check: the own account removes');
  });

  await t.test('merging and estimating never touch a foreign entry', async () => {
    const source = await setEntry(foreign);
    const target = await setEntry(foreign);
    await on(async (/** @type {import('../helpers/db').TestTx} */ tx) => {
      await purchases.putEntryTogether(tx, 'set', source, target, 3, [own]);
      await purchases.setPriceEstimated(tx, 'set', target, 1, [own]);
    });
    assert.ok(await read('set_acquisitions', source), 'the source row stays');
    const row = await read('set_acquisitions', target);
    assert.deepEqual([row.quantity, Number(row.purchase_price), row.price_estimated], [3, 10, false]);
    await on((/** @type {import('../helpers/db').TestTx} */ tx) =>
      purchases.putEntryTogether(tx, 'set', source, target, 3, [foreign]),
    );
    assert.equal((await read('set_acquisitions', target)).quantity, 6, 'counter-check: the own account merges');
    assert.equal(await read('set_acquisitions', source), undefined);
  });
});
