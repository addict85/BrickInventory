/**
 * The gallery sorted by value: finances value every set (one valuation path) and keep the result per
 * scope; the database sorts and pages by it. Pages concatenated give the unpaged order, sets without
 * a value come last, and each tile holds the numbers the set detail shows. The list reads in one
 * transaction (one pool connection), and without page_size it stops at SET_UNPAGED_LIMIT with the real
 * total.
 *
 * Counter-checks (17.12.2026, each alone):
 *   A  in valueKeys() (src/sets/repository/sets.ts) the s.sort_value column dropped → red: “pages of a value
 *      sort …”
 *   B  readSets() without readTogether() → red: “the list reads over one connection” (10 instead of 1)
 *   C  the unpaged cut with size 1_000_000 instead of SET_UNPAGED_LIMIT → red: “without page_size …” (5001)
 *   D  the count of a cut unpaged list left out → red: the same test (total 5000)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const pg = require('pg');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, handlerModule } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet } = require('../helpers/inventory');

const SORTS = ['value_desc', 'value_asc', 'pnl_desc', 'pnl_asc'];

test('value sort, one connection and the unpaged limit', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const NAME = `vs-${P}`,
    BIG = `vs-big-${P}`;
  // Market price, purchase price: two equal values, one set without a market price, one without either.
  /** @type {[string, number | null, number | null][]} */
  const SETS = [
    [`vs${P}a-1`, 120, 100],
    [`vs${P}b-1`, 80, 100],
    [`vs${P}c-1`, 120, 60],
    [`vs${P}d-1`, null, 50],
    [`vs${P}e-1`, 30, null],
    [`vs${P}f-1`, null, null],
  ];
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, BIG]]);
  const insertUser = async (/** @type {string} */ n) =>
    (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [n])).id;
  const uid = await insertUser(NAME);
  const big = await insertUser(BIG);
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
  const numbers = SETS.map(s => s[0]);
  for (const [i, [sn, market, purchase]] of SETS.entries()) {
    await holdsSet(db, uid, sn, 1 + (i % 2), {
      price: purchase,
      addedAt: new Date(Date.now() - i * 86_400_000).toISOString(),
    });
    if (market !== null)
      await db.run(
        `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price, total_quantity)
         VALUES ($1, 'N', 'CHF', $2, $2, 3)`,
        [sn, market],
      );
  }
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, big]]).catch(() => {});
    await db.run('DELETE FROM price_cache WHERE set_number = ANY($1)', [numbers]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  /** @returns {Promise<any>} */
  const list = async (/** @type {string} */ query) => await (await fetch(`${base}/api/v2/sets?${query}`)).json();

  await t.test('pages of a value sort give the unpaged order with the detail’s numbers', async () => {
    for (const sort of SORTS) {
      /** @type {any[]} */
      const whole = (await list(`sort=${sort}`)).sets;
      assert.equal(whole.length, SETS.length, sort);
      /** @type {any[]} */
      const pages = [];
      for (let page = 1; page <= 3; page++) {
        const r = await list(`sort=${sort}&page=${page}&page_size=2`);
        assert.equal(r.total, SETS.length, `${sort}: total`);
        pages.push(...r.sets);
      }
      assert.deepEqual(
        pages.map(s => s.set_number),
        whole.map(s => s.set_number),
        `${sort}: pages`,
      );
      const field = sort.startsWith('value') ? 'tile_value_total' : 'tile_pnl_pct';
      const keys = whole.map(s => s[field]);
      const valued = keys.filter(v => v !== null);
      assert.ok(valued.length >= 2, `${sort}: the data must value at least two sets`);
      assert.deepEqual(keys.slice(valued.length), Array(keys.length - valued.length).fill(null), `${sort}: nulls last`);
      const sorted = [...valued].sort((a, b) => (sort.endsWith('desc') ? b - a : a - b));
      assert.deepEqual(valued, sorted, `${sort}: order`);
    }
    for (const s of (await list('sort=value_desc&page=1&page_size=6')).sets) {
      const detail = (await (await fetch(`${base}/api/v2/sets/${s.set_number}`)).json()).set;
      for (const f of ['tile_price', 'tile_pnl_pct', 'tile_source', 'tile_value_total'])
        assert.equal(s[f], detail[f], `${s.set_number}: ${f}`);
    }
  });

  await t.test('the list reads over one connection', async () => {
    const H = handlerModule(_req);
    /** @type {any} */
    const pool = pg.Pool.prototype;
    const connect = pool.connect;
    let taken = 0;
    pool.connect = function (/** @type {any[]} */ ...a) {
      taken++;
      return connect.apply(this, a);
    };
    try {
      const r = await H.readSets(uid, { sort: 'value_desc', page: 1, page_size: 2 });
      assert.equal(r.sets.length, 2);
    } finally {
      pool.connect = connect;
    }
    assert.equal(taken, 1);
  });

  await t.test('without page_size the list stops at the limit and names the real total', async () => {
    const { SET_UNPAGED_LIMIT } = _req('src/sets/read.js');
    await db.run(
      `INSERT INTO sets (user_id, set_number) SELECT $1, 'vsbig' || g || '-1' FROM generate_series(1, $2) g`,
      [big, SET_UNPAGED_LIMIT + 1],
    );
    const H = handlerModule(_req);
    const r = await H.readSets(big, {});
    assert.equal(r.sets.length, SET_UNPAGED_LIMIT);
    assert.equal(r.total, SET_UNPAGED_LIMIT + 1);
  });
});
