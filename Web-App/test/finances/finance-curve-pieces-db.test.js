/**
 * The finance tab values once: the overview with `pieces=1` carries the valued parts and figures of its
 * own snapshot, and a period change (/finance/curve) draws only the chart from the basis of the last
 * overview — the same chart the overview of that period gives. The curve takes a bucket's first and last
 * price from the kept points of the history (price_curves, price-curves-db.test.js).
 *
 * Counter-checks (intended, each alone):
 *   K  (26.12.2026) tableRows() returns the valuation's rows as they are → red: “the overview carries the valued pieces”
 *   A  `pieces` left out of financeOverview()'s answer → red: “the overview carries the valued pieces”
 *   B  financeOverview() ignoring `reuseBasis` (always a fresh snapshot) → red: “a period change reads
 *      the last snapshot” (part_acquisitions is read again)
 *   C  the version left out of basisKey() → red: “a moved price values again”
 *   D  a month keeping its first price when a later one is appended (migration 0314) → red: “a bucket's first and
 *      last price” (the last month shows 115 instead of 120)
 *   E  price_of() taking a row without a price for one → red: same place (they begin and end the curve)
 *   F  pricesPerBucket() taking the first bucket's last price → red: same place (the curve begins at 105)
 *   G  pricesPerBucket() starting at 0 for an item without a price in any bucket drawn → red: “a history that
 *      begins today …” (the curve jumps by 40 at its end)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const inv = require('../helpers/inventory');
const pg = require(path.join(ROOT, 'node_modules', 'pg'));

const db = S.testData();
const P = process.pid;
const SET = `fcp${P}-1`;
const PART = `fcp${P}p`;
const FIG = `fcp${P}f`;

/** SQL statements sent while `f` runs. @template T @param {() => Promise<T>} f */
async function recorded(f) {
  const proto = pg.Client.prototype;
  const query = proto.query;
  /** @type {string[]} */
  const sent = [];
  proto.query = function (/** @type {any[]} */ ...a) {
    const text = typeof a[0] === 'string' ? a[0] : a[0]?.text;
    if (typeof text === 'string') sent.push(text);
    return query.apply(this, a);
  };
  try {
    return { result: await f(), sent };
  } finally {
    proto.query = query;
  }
}

test('one valuation for the finance tab, the curve from its snapshot', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `fcp_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
  await inv.holdsSet(db, uid, SET, 1, { price: 90 });
  await inv.holdsPart(db, uid, PART, { quantity: 3, price: 2 });
  await inv.holdsMinifig(db, uid, FIG, { quantity: 1, price: 7 });
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, total_quantity)
     VALUES ($1, 'N', 'CHF', 130, 130, 125, 135, 3)`,
    [SET],
  );
  // Two records per month (price_history keeps one per day): the first month starts at its first price,
  // the others end at their last. A record without a price (0, 0) counts for neither.
  for (const [month, day, price] of [
    [3, 0, 0],
    [3, 1, 100],
    [3, 10, 105],
    [2, 2, 108],
    [2, 10, 110],
    [1, 2, 115],
    [1, 12, 120],
    [1, 14, 0],
  ])
    await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
       VALUES ($1, 'N', 'CHF', $2, $2,
               date_trunc('month', NOW()) - make_interval(months => $3) + make_interval(days => $4, hours => 12))`,
      [SET, price, month, day],
    );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run('DELETE FROM price_cache WHERE set_number = $1', [SET]).catch(() => {});
    await db.run('DELETE FROM price_history WHERE set_number = $1', [SET]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  /** @returns {Promise<any>} */
  const get = async (/** @type {string} */ p) => await (await fetch(`${base}${p}`)).json();

  await t.test('the overview carries the valued pieces', async () => {
    const withPieces = await get('/api/v2/finance/overview?period=week&pieces=1');
    const parts = await get('/api/v2/finance/parts-valuation');
    const figs = await get('/api/v2/finance/minifigs-valuation');
    assert.equal(withPieces.success, true, JSON.stringify(withPieces));
    assert.ok(parts.parts.length === 1 && figs.figs.length === 1, 'the test data has one part and one figure');
    // The valuation's numbers, without what the table does not draw.
    for (const [kind, rows, whole] of [
      ['parts', withPieces.pieces.parts, parts.parts],
      ['figures', withPieces.pieces.figs, figs.figs],
    ]) {
      assert.equal(rows.length, whole.length);
      const [row] = rows;
      assert.ok(row.purchase_total > 0 && row.acquisitions.length > 0, JSON.stringify(row));
      const { acquisitions, ...fields } = row;
      const picked = Object.fromEntries(Object.keys(fields).map(f => [f, whole[0][f]]));
      assert.deepEqual(fields, picked, `the overview carries the valued pieces (${kind})`);
      const purchase = Object.fromEntries(Object.keys(acquisitions[0]).map(f => [f, whole[0].acquisitions[0][f]]));
      assert.deepEqual(acquisitions[0], purchase, `the overview carries the valued pieces (${kind}, purchase)`);
      assert.ok(
        !('total_value' in row || 'conditions' in row || 'pnl_pct' in acquisitions[0]),
        `the overview carries the valued pieces (${kind}): ${JSON.stringify(row)}`,
      );
    }
    const plain = await get('/api/v2/finance/overview?period=week');
    assert.equal(plain.pieces, undefined, 'without pieces=1 the answer stays as before');
  });

  await t.test("a bucket's first and last price", async () => {
    const o = await get('/api/v2/finance/overview?period=year');
    assert.deepEqual(
      o.chart.points.map((/** @type {{ value: number }} */ p) => p.value),
      [100, 110, 120, 130],
      "a bucket's first and last price",
    );
  });

  await t.test('the curve equals the overview’s chart, period by period', async () => {
    for (const period of ['week', 'month', 'year', 'max']) {
      const overview = await get(`/api/v2/finance/overview?period=${period}`);
      const curve = await get(`/api/v2/finance/curve?period=${period}`);
      assert.equal(curve.success, true, JSON.stringify(curve));
      assert.equal(curve.currency, 'CHF');
      assert.deepEqual(curve.chart, overview.chart, `the curve equals the overview's chart (${period})`);
    }
  });

  await t.test('a history that begins today is no growth', async () => {
    const LATE = `fcp${P}late-1`;
    await inv.holdsSet(db, uid, LATE, 1, { price: 40 });
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, avg_price) VALUES ($1, 'N', 'CHF', 40)`,
      [LATE],
    );
    await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price) VALUES ($1, 'N', 'CHF', 40)`,
      [LATE],
    );
    const o = await get('/api/v2/finance/overview?period=year');
    await db.run('DELETE FROM set_acquisitions WHERE user_id = $1 AND set_number = $2', [uid, LATE]);
    await db.run('DELETE FROM sets WHERE user_id = $1 AND set_number = $2', [uid, LATE]);
    await db.run('DELETE FROM price_history WHERE set_number = $1', [LATE]);
    await db.run('DELETE FROM price_cache WHERE set_number = $1', [LATE]);
    assert.deepEqual(
      o.chart.points.map((/** @type {{ value: number }} */ p) => p.value),
      [140, 150, 160, 170],
    );
  });

  await t.test('a period change reads the last snapshot', async () => {
    await get('/api/v2/finance/overview?period=week');
    const { result, sent } = await recorded(() => get('/api/v2/finance/curve?period=month'));
    assert.equal(result.success, true);
    assert.ok(!sent.some(s => /part_acquisitions/.test(s)), 'a period change reads the last snapshot');
  });

  await t.test('a moved price values again', async () => {
    await get('/api/v2/finance/overview?period=week');
    await db.run(`UPDATE price_cache SET avg_price = 140, qty_avg_price = 140 WHERE set_number = $1`, [SET]);
    const { result, sent } = await recorded(() => get('/api/v2/finance/curve?period=week'));
    assert.ok(
      sent.some(s => /part_acquisitions/.test(s)),
      'a moved price values again',
    );
    assert.equal(result.chart.points.at(-1).value, 140, 'the curve ends at the new market value');
  });
});
