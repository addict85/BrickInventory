/**
 * Finances and the parts list read a request in one transaction: one pool connection per call instead of
 * one per query. A manual part without a BrickLink number asks the lookup on every valuation; the lookup
 * table outlives the request, so its loader must come from the call, not from the first caller's
 * (long closed) transaction.
 *
 * Counter-checks (18.12.2026, each alone):
 *   A  lookupTable() in src/finances/calculation/blLookup.ts takes the loader once again at creation
 *      → red: “a second valuation …” (query after the end of its transaction)
 *   B  readsTogether() taken off financeOverview in src/finances/area.ts → red: “every read over one
 *      connection” (overview: 9 instead of 1)
 *   C  partsQuery() reads without readTogether() → red: the same test (parts list: 4 instead of 1)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const pg = require('pg');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const sources = require('../helpers/sources');
const _req = sources.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { holdsSet, holdsPart } = require('../helpers/inventory');

test('finances and parts read over one connection', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const NAME = `fin1-${P}`,
    SN = `FIN${P}-1`,
    PART = `fin${P}x`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const U = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [U]);
  await holdsSet(db, U, SN, 1, { price: 40 });
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price, total_quantity)
     VALUES ($1, 'N', 'CHF', 55, 55, 3)`,
    [SN],
  );
  await db.run(`INSERT INTO part_catalog (part_number, part_name) VALUES ($1, 'Fin') ON CONFLICT DO NOTHING`, [PART]);
  // Manual and without a row in bl_mapping: every valuation asks the lookup's loader again.
  await holdsPart(db, U, PART, { colorId: 5, quantity: 2, price: 1.5 });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [U]).catch(() => {});
    await db.run('DELETE FROM price_cache WHERE set_number = $1', [SN]).catch(() => {});
    await db.run('DELETE FROM part_catalog WHERE part_number = $1', [PART]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const S = sources.testServices();
  const viewer = { user: U };

  await t.test('a second valuation asks the BrickLink lookup through its own transaction', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await S.finances.valueParts(U, viewer);
      assert.deepEqual(
        r.parts.map((/** @type {any} */ p) => [p.part_number, p.quantity]),
        [[PART, 2]],
        `call ${i + 1}`,
      );
    }
  });

  await t.test('every read over one connection', async () => {
    /** @type {Array<[string, () => Promise<any>, (r: any) => void]>} */
    const reads = [
      ['overview', () => S.finances.financeOverview(U, viewer, 'year'), r => assert.equal(r.positions.total, 2)],
      ['pnl', () => S.finances.gainAndLoss(U, viewer), r => assert.equal(r.sets.length, 1)],
      ['valuation', () => S.finances.valueSets(U, viewer), r => assert.equal(r.sets.length, 1)],
      ['parts valuation', () => S.finances.valueParts(U, viewer), r => assert.equal(r.parts.length, 1)],
      ['parts stats', () => S.parts.partStats(viewer), r => assert.equal(r.unique_parts, 1)],
      // Last: it may start the BrickLink reload in the background, which would count for the next read.
      [
        'parts list',
        () => S.parts.readParts(viewer, { page: 1, page_size: 10 }),
        r => assert.ok(r.parts.some((/** @type {any} */ p) => p.part_number === PART)),
      ],
    ];
    /** @type {any} */
    const pool = pg.Pool.prototype;
    const connect = pool.connect;
    for (const [name, read, check] of reads) {
      let taken = 0;
      pool.connect = function (/** @type {any[]} */ ...a) {
        taken++;
        return connect.apply(this, a);
      };
      try {
        check(await read());
      } finally {
        pool.connect = connect;
      }
      assert.equal(taken, 1, name);
    }
  });
});
