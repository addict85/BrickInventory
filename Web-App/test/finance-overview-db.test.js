/**
 * GET /api/v2/finance/overview: one snapshot per request. Cards, counts, price range and chart
 * come from the same calculation, through the real route and its contract check.
 *
 * Counter-checks (each seen red, then reverted):
 *   A  overview.ts valueCurve(…, endValue) given `cards.total_market_value` instead of
 *      `cards.market_value` → red: “the chart ends at the market value of the cards”
 *   B  repository/profitLoss.ts latestMarketPrices() with `AND fetched_at > NOW() - interval '24 hours'`
 *      → red: “an aged price still counts” (valued 3 instead of 4, cost and value drop)
 *   C  overview.ts priceRange() avg summed over all positions with a market price → red:
 *      “price range avg is the market value”
 *   D  overview.ts cardsOf() pnl_amount from the unrounded difference of the positions
 *      (sum(p => current − purchase)) → red: “P/L is market value minus cost basis”
 *      (1/3-cent prices make the unrounded difference miss by a cent)
 *   E  overview.ts chartOf() ticks from the values alone, without the reference → red: the
 *      first request answers 500, the contract rejects reference_line.frac < 0
 *   F  portfolio/curve.ts addPosition() adds only sets → red: “parts and figures are in the curve”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const _req = require('./helpers/sources').buildAndRequire();
const { accessOrSkip } = require('./helpers/db');
const { testServer } = require('./helpers/server');
const { holdsSet, holdsPart, holdsMinifig, catalogSet } = require('./helpers/inventory');

const NAME = `overview_${process.pid}`;
const P = process.pid;
const SET_A = `81${P}-1`,
  SET_B = `82${P}-1`,
  SET_C = `83${P}-1`,
  SET_D = `84${P}-1`,
  PART = `ov${P}`,
  COLOR = 11,
  FIG = `of${P}`;
const SETS = [SET_A, SET_B, SET_C, SET_D];

test('finance overview: one snapshot for cards and chart', { concurrency: 1 }, async t => {
  const db = await accessOrSkip(t, _req);
  if (!db) return;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1,'x') RETURNING id`, [NAME])).id;
  const clean = async () => {
    await db.run('DELETE FROM price_cache WHERE set_number = ANY($1)', [SETS]);
    await db.run('DELETE FROM price_history WHERE set_number = ANY($1)', [SETS]);
    await db.run('DELETE FROM part_price_cache WHERE part_number = $1', [PART]);
    await db.run('DELETE FROM part_price_history WHERE part_number = $1', [PART]);
    await db.run('DELETE FROM minifig_price_cache WHERE fig_number = $1', [FIG]);
    await db.run('DELETE FROM minifig_price_history WHERE fig_number = $1', [FIG]);
  };
  await clean();
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await clean();
    await db.pool.end().catch(() => {});
  });
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
  for (const sn of SETS) await catalogSet(db, sn, { name: sn });

  // A: two copies at 100.003, market 150.002 (range 120–180) and a history.
  // The odd fractions make an unrounded P/L miss the rounded cards by a cent.
  await holdsSet(db, uid, SET_A, 2, { price: 100.003 });
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, fetched_at)
     VALUES ($1,'N','CHF',120,150.002,180,150, NOW())`,
    [SET_A],
  );
  await db.run(
    `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     VALUES ($1,'N','CHF',130,130, NOW() - INTERVAL '20 days'), ($1,'N','CHF',140,140, NOW() - INTERVAL '10 days')`,
    [SET_A],
  );
  // B: bought at 50, priced 40 — the row is fresh now and aged further below.
  await holdsSet(db, uid, SET_B, 1, { price: 50 });
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, fetched_at)
     VALUES ($1,'N','CHF',0,40,0,40, NOW())`,
    [SET_B],
  );
  // C: no purchase price; D: no market price.
  await holdsSet(db, uid, SET_C, 1);
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, fetched_at)
     VALUES ($1,'N','CHF',60,70,80,70, NOW())`,
    [SET_C],
  );
  await holdsSet(db, uid, SET_D, 1, { price: 30 });
  // A part with history and a figure without.
  await holdsPart(db, uid, PART, { colorId: COLOR, quantity: 4, price: 0.2 });
  await db.run(
    `INSERT INTO part_price_cache (part_number, color_id, condition, currency_code, avg_price, qty_avg_price, fetched_at)
     VALUES ($1,$2,'N','CHF',0.25,0.25, NOW())`,
    [PART, COLOR],
  );
  await db.run(
    `INSERT INTO part_price_history (part_number, color_id, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     VALUES ($1,$2,'N','CHF',0.5,0.5, NOW() - INTERVAL '15 days')`,
    [PART, COLOR],
  );
  await holdsMinifig(db, uid, FIG, { quantity: 1, price: 5 });
  await db.run(
    `INSERT INTO minifig_price_cache (fig_number, condition, currency_code, avg_price, qty_avg_price, fetched_at)
     VALUES ($1,'N','CHF',8,8, NOW())`,
    [FIG],
  );

  const srv = testServer(_req, { session: { userId: uid }, t });
  const overview = async (period = 'month') => {
    const r = await fetch(`${srv.base}/api/v2/finance/overview?period=${period}`);
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    return body;
  };

  const o = await overview();
  // 2 × 150.002 + 40 + 4 × 0.25 + 8 = 349.004 → 349.00; cost 2 × 100.003 + 50 + 0.8 + 5 = 255.806 → 255.81
  const MARKET = 349,
    COST = 255.81;

  await t.test('the cards over the valued positions', () => {
    assert.equal(o.cards.market_value, MARKET);
    assert.equal(o.cards.cost_basis, COST);
    assert.equal(o.cards.total_market_value, 419);
    assert.equal(o.cards.total_paid, 285.81);
    assert.equal(o.cards.cost_partial, true);
    assert.equal(o.cards.value_partial, true);
    assert.deepEqual(o.positions, {
      total: 6,
      valued: 4,
      without_market_price: 1,
      without_purchase_price: 1,
      estimated_purchase_prices: 0,
      foreign_currency_purchases: 0,
    });
    assert.deepEqual(o.excluded, { without_market_price_cost: 30, without_purchase_price_value: 70 });
    assert.deepEqual(o.sections.parts, { purchase: 0.8, value: 1 });
  });

  await t.test('P/L is market value minus cost basis', () => {
    assert.equal(o.cards.pnl_amount, Math.round((o.cards.market_value - o.cards.cost_basis) * 100) / 100);
    assert.equal(o.cards.pnl_amount, 93.19);
  });

  await t.test('price range avg is the market value', () => {
    assert.equal(o.price_range.avg, o.cards.market_value);
    // A: 2 × 120 / 2 × 180; B without a range stands at its average; part and figure too.
    assert.equal(o.price_range.min, 240 + 40 + 1 + 8);
    assert.equal(o.price_range.max, 360 + 40 + 1 + 8);
  });

  await t.test('the chart ends at the market value of the cards', () => {
    const last = o.chart.points.at(-1);
    assert.equal(last.value, o.cards.market_value);
    assert.equal(last.x_frac, 1);
    assert.equal(o.chart.change.to, o.cards.market_value);
    assert.equal(o.chart.change.since, o.chart.points[0].date);
    assert.equal(o.chart.enough_history, true);
  });

  await t.test('parts and figures are in the curve', () => {
    // 20 days ago: A 2 × 130, B flat 40 (no history), the part at its first price 0.5, the figure flat 8.
    assert.equal(o.chart.points[0].value, 260 + 40 + 2 + 8);
    // 15 days ago the part's record; 10 days ago A at 140.
    assert.deepEqual(
      o.chart.points.map(p => p.value),
      [310, 310, 330, MARKET],
    );
    assert.ok(
      o.chart.points.every((p, i, a) => i === 0 || p.x_frac > a[i - 1].x_frac),
      'x by time',
    );
  });

  await t.test('y ticks include the reference line', () => {
    const ticks = o.chart.y_ticks.map(y => y.value);
    assert.ok(ticks[0] <= COST && COST <= ticks.at(-1), `${COST} outside ${ticks}`);
    assert.equal(o.chart.reference_line.value, COST);
    const span = ticks.at(-1) - ticks[0];
    assert.equal(o.chart.reference_line.frac, Math.round(((COST - ticks[0]) / span) * 10000) / 10000);
    for (const p of o.chart.points) assert.ok(p.y_frac >= 0 && p.y_frac <= 1);
  });

  await t.test('an aged price still counts', async () => {
    await db.run(`UPDATE price_cache SET fetched_at = NOW() - INTERVAL '3 days' WHERE set_number = $1`, [SET_B]);
    await db.run(`UPDATE part_price_cache SET fetched_at = NOW() - INTERVAL '3 days' WHERE part_number = $1`, [PART]);
    const aged = await overview();
    assert.deepEqual(aged.cards, o.cards);
    assert.deepEqual(aged.positions, o.positions);
    assert.deepEqual(aged.price_range, o.price_range);
    assert.ok(aged.prices_oldest_at < o.prices_oldest_at, 'the oldest price is reported');
  });

  await t.test('/pnl and /portfolio-history agree with the overview', async () => {
    const pnl = await (await fetch(`${srv.base}/api/v2/finance/pnl`)).json();
    assert.equal(Number(pnl.totals.baseline_market_value), o.cards.market_value);
    assert.equal(Number(pnl.totals.baseline_cost), o.cards.cost_basis);
    const h = await (await fetch(`${srv.base}/api/v2/finance/portfolio-history?period=month`)).json();
    assert.deepEqual(
      h.points.map(p => p.value),
      o.chart.points.map(p => p.value),
    );
  });
});
