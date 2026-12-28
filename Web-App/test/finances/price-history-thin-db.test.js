/**
 * Older prices are thinned to one a week, and nothing computed from them moves: the value curve by month, the
 * first price an item without a purchase price is measured against, and the last 90 days stay as they were.
 *
 * Counter-checks (each alone):
 *   A  the check for an earlier price left out of thinPrices() → red: “the figures stay” (the first price goes,
 *      baseline and first point move)
 *   B  the check for the month left out → red: “the figures stay” (a month ends on another price)
 *   C  replacements may be rows without a price → red: “the figures stay” (the month's last price goes)
 *   D  DAILY_DAYS at 30 → red: “the figures stay, …” at “the last 90 days keep every price”
 *   E  the reached date not remembered → red: “a second run reads only what has aged” (a row put into a thinned
 *      week is removed again)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const inv = require('../helpers/inventory');

const db = S.testData();
const P = process.pid;
const SET = `thn${P}-1`;
const PART = `thn${P}p`;
const FIG = `thn${P}f`;
/** How far back the prices go: at least 400 days, and from there to a Monday early in a month. The first price must
 * have a later one in its week and its month; otherwise it stays for that reason, and A shows nothing. */
const DAYS =
  Array.from({ length: 60 }, (_, i) => 400 + i).find(d => {
    const first = new Date(Date.now() - d * 86_400_000);
    return first.getUTCDay() === 1 && first.getUTCDate() <= 20;
  }) ?? 400;
const STATE = `DELETE FROM run_state WHERE key LIKE 'price_history_thinned_%'`;

test('older prices are thinned without moving a figure', { concurrency: 1, timeout: 90_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [`thn_${P}`]))
    .id;
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
  await db.run(STATE);
  await inv.holdsSet(db, uid, SET, 1, { price: null });
  await inv.holdsPart(db, uid, PART, { quantity: 3, price: 2 });
  await inv.holdsMinifig(db, uid, FIG, { quantity: 1, price: 7 });
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, avg_price) VALUES ($1, 'N', 'CHF', 900)`,
    [SET],
  );
  // One price a day, each different; every last day of a month has a row without a price.
  const day = `NOW() - make_interval(days => d)`;
  const price = `CASE WHEN date_trunc('month', ${day}) <> date_trunc('month', ${day} + interval '1 day') THEN 0 ELSE 500 - d END`;
  const daily = `FROM generate_series(0, ${DAYS}) d`;
  await db.run(
    `INSERT INTO price_history (set_number, condition, currency_code, avg_price, recorded_at) SELECT $1, 'N', 'CHF', ${price}, ${day} ${daily}`,
    [SET],
  );
  await db.run(
    `INSERT INTO part_price_history (part_number, color_id, condition, currency_code, avg_price, recorded_at)
     SELECT $1, 5, 'N', 'CHF', ${price}, ${day} ${daily}`,
    [PART],
  );
  await db.run(
    `INSERT INTO minifig_price_history (fig_number, condition, currency_code, avg_price, recorded_at)
     SELECT $1, 'N', 'CHF', ${price}, ${day} ${daily}`,
    [FIG],
  );
  t.after(async () => {
    await db.run(STATE);
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    for (const [table, column, nr] of [
      ['price_cache', 'set_number', SET],
      ['price_history', 'set_number', SET],
      ['part_price_history', 'part_number', PART],
      ['minifig_price_history', 'fig_number', FIG],
    ])
      await db.run(`DELETE FROM ${table} WHERE ${column} = $1`, [nr]);
    await db.pool.end();
  });
  const { base } = testServer(_req, { session: { userId: uid, username: `thn_${P}` }, t });
  const get = async (/** @type {string} */ p) => await (await fetch(`${base}${p}`)).json();
  const figures = async () => ({
    chart: (await get('/api/v2/finance/overview?period=max')).chart,
    baseline: (await get('/api/v2/finance/pnl')).sets.map((/** @type {any} */ s) => s.baseline_price),
  });
  const thin = () => S.testServices().finances.deleteOldPrices();
  const ages = (/** @type {string} */ where) =>
    db
      .all(`SELECT (CURRENT_DATE - recorded_at::date) AS age FROM ${where} ORDER BY 1`, [])
      .then((/** @type {{ age: number }[]} */ rows) => rows.map(r => r.age));

  await t.test('the figures stay, older prices go', async () => {
    const before = await figures();
    assert.ok(before.chart.points.length >= 13, JSON.stringify(before.chart.points));
    assert.deepEqual(before.baseline, [500 - DAYS]);
    const removed = await thin();
    assert.deepEqual(await figures(), before, 'the figures stay');
    for (const where of [
      `price_history WHERE set_number = '${SET}'`,
      `part_price_history WHERE part_number = '${PART}'`,
      `minifig_price_history WHERE fig_number = '${FIG}'`,
    ]) {
      const kept = await ages(where);
      assert.deepEqual(
        kept.filter(a => a <= 90),
        Array.from({ length: 91 }, (_, i) => i),
        `the last 90 days keep every price (${where})`,
      );
      // 45 to 50 weeks, 11 to 13 months and the first one: nowhere near the 310 days there were.
      const old = kept.filter(a => a > 97).length;
      assert.ok(old >= 43 && old <= 70, `${where}: ${old} older prices`);
    }
    assert.ok(removed > 3 * 230, String(removed));
  });

  await t.test('a second run reads only what has aged', async () => {
    assert.equal(await thin(), 0);
    const again = await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price, recorded_at)
       SELECT $1, 'N', 'CHF', 1, date_trunc('week', NOW()) - interval '200 days' + make_interval(days => d)
         FROM generate_series(0, 6) d ON CONFLICT DO NOTHING`,
      [SET],
    );
    assert.ok((again.changes ?? 0) > 3);
    assert.equal(await thin(), 0, 'a second run reads only what has aged');
    // Two weeks on, the two weeks that have aged meanwhile are thinned.
    S.testServices().account.clock.ago(14 * 86_400_000);
    const later = await thin();
    assert.ok(later >= 3 * 8 && later <= 3 * 14, String(later));
  });
});
