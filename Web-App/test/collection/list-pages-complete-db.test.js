/**
 * Pages of a list put together are the whole stock, for every sort: with equal years, prices or names an order
 * without a unique last column lets PostgreSQL place equal rows differently on every page, and some never show.
 * Without page_size the manual parts stop at their limit and the total names what is missing.
 *
 * Counter-checks (26.12.2026, each alone):
 *   A  `, s.set_number ASC` removed from year_desc and price_desc in SET_SORTS → red: “every sort of the set list …”
 *      (year_desc: 356 of 480 sets)
 *   B  the order of manualParts() ends with t.part_number → red: “the pages of the manual parts …”
 *   C  MANUAL_UNPAGED_LIMIT = 1_000_000 → red: “without page_size …”
 *   D  accountCurrencyJoin() without the account's setting (value 'CHF') → red: “purchases in the account’s currency …”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

const SORTS = [
  ...['added_desc', 'added_asc', 'name_asc', 'name_desc', 'num_asc', 'num_desc', 'year_desc', 'year_asc'],
  ...['purchase_desc', 'purchase_asc', 'price_desc', 'price_asc', 'purchase_total_desc', 'purchase_total_asc'],
  ...['qty_desc', 'qty_asc', 'value_desc', 'pnl_asc'],
];
const SETS = 480;
const LIMIT = 50_000;

test('pages of a list are the whole list', { concurrency: 1, timeout: 120_000 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const [NAME, BIG] = [`pages-${P}`, `pages-big-${P}`];
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, BIG]]);
  const insertUser = async (/** @type {string} */ n) =>
    (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [n])).id;
  const uid = await insertUser(NAME);
  const big = await insertUser(BIG);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, big]]).catch(() => {});
    await db.run(`DELETE FROM rb_sets WHERE set_num LIKE $1`, [`pg${P}x%`]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'EUR')`, [uid]);
  // Everything a sort reads is equal on all sets: only the last column of the order tells them apart.
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year) SELECT $1 || g || '-1', 'Same', 2001 FROM generate_series(1, $2) g`,
    [`pg${P}x`, SETS],
  );
  await db.run(
    `INSERT INTO sets (user_id, set_number, added_at)
     SELECT $1, $2 || g || '-1', '2026-01-02T03:04:05Z' FROM generate_series(1, $3) g`,
    [uid, `pg${P}x`, SETS],
  );
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, currency, created_at)
     SELECT $1, $2 || g || '-1', 1, 50, 'EUR', '2026-01-02T03:04:05Z' FROM generate_series(1, $3) g`,
    [uid, `pg${P}x`, SETS],
  );
  const manual = async (/** @type {number} */ user, /** @type {number} */ numbers, /** @type {number} */ colors) => {
    await db.run(
      `INSERT INTO parts (user_id, part_number, color_id, source)
       SELECT $1, 'pg${P}p' || n, c, 'manual' FROM generate_series(1, $2) n, generate_series(1, $3) c`,
      [user, numbers, colors],
    );
    await db.run(
      `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price, currency)
       SELECT user_id, part_number, color_id, 2, 1.5, 'EUR' FROM parts WHERE user_id = $1 AND source = 'manual'`,
      [user],
    );
  };
  await manual(uid, 2, 150);
  await manual(big, 501, 100);
  const own = testServer(_req, { session: { userId: uid, username: NAME }, t });
  const large = testServer(_req, { session: { userId: big, username: BIG }, t });
  /** @returns {Promise<any>} */
  const get = async (/** @type {string} */ base, /** @type {string} */ path) => {
    const r = await fetch(`${base}/api/v2/${path}`);
    assert.equal(r.status, 200, `${path}: ${r.status}`);
    return r.json();
  };

  await t.test('every sort of the set list shows every set exactly once', async () => {
    for (const sort of SORTS) {
      const seen = new Set();
      for (let page = 1; page <= SETS / 60; page++) {
        const r = await get(own.base, `sets?sort=${sort}&page=${page}&page_size=60`);
        assert.equal(r.total, SETS, sort);
        for (const s of r.sets) seen.add(s.set_number);
      }
      assert.equal(seen.size, SETS, `${sort}: ${seen.size} of ${SETS} sets shown`);
    }
  });

  await t.test('the pages of the manual parts show every part in every color once', async () => {
    const seen = new Set();
    for (let page = 1; page <= 10; page++) {
      const r = await get(own.base, `parts/manual?page=${page}&page_size=30`);
      assert.deepEqual([r.total, r.page, r.page_size, r.parts.length], [300, page, 30, 30]);
      for (const p of r.parts) seen.add(`${p.part_number}|${p.color_id}`);
    }
    assert.equal(seen.size, 300, `${seen.size} of 300 parts shown`);
    const searched = await get(own.base, `parts/manual?page=2&page_size=100&search=pg${P}p2`);
    assert.deepEqual([searched.total, searched.parts.length], [150, 50]);
  });

  await t.test('purchases in the account’s currency count on the page', async () => {
    const { parts } = await get(own.base, 'parts/manual?page=1&page_size=5');
    for (const p of parts)
      assert.deepEqual([p.quantity, p.acq_count, p.avg_purchase_price, p.conditions], [2, 1, 1.5, ['N']]);
    const { sets } = await get(own.base, 'sets?page=1&page_size=5');
    for (const s of sets) assert.equal(s.avg_purchase_price, 50);
  });

  await t.test('without page_size the manual parts stop at the limit and say so', async () => {
    const r = await get(large.base, 'parts/manual');
    assert.deepEqual([r.parts.length, r.total], [LIMIT, LIMIT + 100]);
    const all = await get(own.base, 'parts/manual');
    assert.deepEqual([all.parts.length, all.total], [300, 300]);
  });
});
