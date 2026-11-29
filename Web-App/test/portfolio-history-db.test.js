/**
 * Portfolio curve: does the overview's curve compute the same as an independent
 * JavaScript version of the same rule?
 *
 * Counter-check: deleteOldPrices() (src/finances/priceHistory.ts) also deletes with 0 days → red “PRICE_HISTORY_KEEP_DAYS=0 switches cleanup off”.
 *
 * Counter-check “same points as the reference version”: in src/finances/portfolio/curve.ts priceAt()
 * without the backfill (carry starts at 0) → red for week, month and year: their first points
 * miss the sets whose next record comes later (max starts in a month where every set has one).
 *
 * Counter-check “the first bucket starts at its first price”: in curve.ts priceAt() the first
 * bucket at its last price → red for max (its first month holds many records per set).
 *
 * Counter-check “a used copy follows the used price”: in curve.ts addPosition() the series of the
 * other condition preferred over its own → red, the curve follows the new price.
 */
require('./helpers/system-frame');
const test = require('node:test');
const { environment, testData } = require('./helpers/sources');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const _req = require('./helpers/sources').buildAndRequire();
const { noDb } = require('./helpers/db');
const db = testData();

const pad = n => String(n).padStart(2, '0');
const localDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WINDOW = { week: 7, month: 30, year: 365, max: null };

/** The same rule straightforwardly: every record of the condition held, the last per bucket
 * (the first in the first bucket), carried forward over gaps and back to the start, today
 * replaced by the market value. The buckets come from the history of both conditions, as
 * the server reads both for its fallback. */
async function comparisonVersion(setQty, condition, period, marketValue) {
  const days = WINDOW[period];
  const all = await db.all(
    `SELECT set_number, condition, avg_price, qty_avg_price,
            to_char(recorded_at,'YYYY-MM-DD') AS day, to_char(recorded_at,'YYYY-MM') AS month
       FROM price_history
      WHERE currency_code='CHF' AND (avg_price > 0 OR qty_avg_price > 0)
        ${days ? `AND recorded_at >= NOW() - INTERVAL '${days} days'` : ''}
      ORDER BY recorded_at ASC`,
  );
  const rows = all.filter(r => r.condition === condition);
  let monthly = period === 'year' || period === 'max';
  if (monthly && new Set(all.map(r => r.month)).size < 2) monthly = false;
  const bucketOf = r => (monthly ? r.month : r.day);
  const today = localDay(new Date());
  const todayBucket = monthly ? today.slice(0, 7) : today;
  const buckets = [...new Set(all.map(bucketOf))].filter(b => b < todayBucket).sort();
  const last = {},
    first = {};
  for (const r of rows) {
    const p = parseFloat(r.avg_price) > 0 ? parseFloat(r.avg_price) : parseFloat(r.qty_avg_price);
    last[r.set_number] ??= {};
    first[r.set_number] ??= {};
    last[r.set_number][bucketOf(r)] = p;
    first[r.set_number][bucketOf(r)] ??= p;
  }
  const values = buckets.map(() => 0);
  for (const [sn, qty] of Object.entries(setQty)) {
    const s = last[sn] || {},
      f = first[sn] || {};
    // Before its first record a set stands at its first price; the series' first bucket
    // counts with its first price, so a period by month begins where one by day does.
    let carry = f[buckets.find(b => b in s)] ?? 0;
    buckets.forEach((b, i) => {
      if (b in s) carry = i === 0 ? f[b] : s[b];
      values[i] += carry * qty;
    });
  }
  return [...values.map(v => Math.round(v * 100) / 100), marketValue];
}

test('the portfolio curve computes the same as the reference version', { concurrency: 1 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    await db.pool.end().catch(() => {});
    noDb(t, e);
    return;
  }

  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  // And the migrations, not only the schema
  const c0 = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c0);
  } finally {
    c0.release();
  }

  const { financeOverview } = _req('src/finances/overview.js');

  await db.run("INSERT INTO users (username,password_hash) VALUES ('ph_a','x'),('ph_b','x')");
  const [u1, u2] = (await db.all('SELECT id FROM users ORDER BY id')).map(r => r.id);
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1,'currency','CHF'), ($2,'currency','CHF')`, [
    u1,
    u2,
  ]);
  // A household: the main account sees the sub-account's holdings (row security).
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1,$2)', [u1, u2]);

  // 30 sets, half on each of two household accounts, different quantities, bought new at 40.
  await db.run(
    `INSERT INTO sets (user_id, set_number)
     SELECT (CASE WHEN g%2=0 THEN $1::int ELSE $2::int END), (10000+g)||'-1'
       FROM generate_series(1,30) g`,
    [u1, u2],
  );
  await db.run(
    `INSERT INTO rb_sets (set_num, name)
     SELECT (10000+g)||'-1', 'Set '||g FROM generate_series(1,30) g
     ON CONFLICT (set_num) DO NOTHING`,
  );
  await db.run(
    `INSERT INTO set_catalog (set_number)
     SELECT (10000+g)||'-1' FROM generate_series(1,30) g
     ON CONFLICT (set_number) DO NOTHING`,
  );
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition)
     SELECT (CASE WHEN g%2=0 THEN $1::int ELSE $2::int END), (10000+g)||'-1', 1 + (g%3), 40, 'N'
       FROM generate_series(1,30) g`,
    [u1, u2],
  );
  // Today's market price: every set at 100, so the curve's end is the cards' market value.
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, fetched_at)
     SELECT (10000+g)||'-1', 'N', 'CHF', 100, NOW() FROM generate_series(1,30) g`,
  );

  // Price history with GAPS: one set writes only every third day. Exactly
  // there carrying forward separates from a simple daily sum — without gaps
  // the comparison would be worthless.
  await db.run(
    `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     SELECT (10000+g)||'-1', 'N', 'CHF', 30 + g + d*0.1, 31 + g,
            (CURRENT_DATE - (400 - d))::timestamptz + interval '9 hours'
       FROM generate_series(1,30) g, generate_series(1,399) d
      WHERE (d + g) % 3 = 0`,
  );
  // Individual days additionally with the used price at a later time: the copies were bought
  // new, so these must not move the curve.
  await db.run(
    `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     SELECT (10000+g)||'-1', 'U', 'CHF', 20 + g, 21 + g,
            (CURRENT_DATE - (400 - d))::timestamptz + interval '18 hours'
       FROM generate_series(1,10) g, generate_series(1,399) d
      WHERE (d + g) % 3 = 0 AND d % 7 = 0`,
  );

  const setsRows = await db.all(
    `SELECT s.set_number, COALESCE(SUM(a.quantity), 0)::int AS quantity
       FROM sets s
       LEFT JOIN set_acquisitions a
              ON a.user_id = s.user_id AND a.set_number = s.set_number
      GROUP BY s.set_number
      ORDER BY s.set_number`,
  );
  const setQty = Object.fromEntries(setsRows.map(r => [r.set_number, r.quantity]));
  const marketValue = 100 * Object.values(setQty).reduce((a, b) => a + b, 0);

  for (const period of ['week', 'month', 'year', 'max']) {
    await t.test(`period ${period}: same points as the reference version`, async () => {
      const alt = await comparisonVersion(setQty, 'N', period, marketValue);
      const fresh = (await financeOverview(u1, [u1, u2], period)).chart.points.map(p => p.value);
      assert.equal(fresh.length, alt.length, `different number of points: ${fresh.length} instead of ${alt.length}`);
      for (let i = 0; i < alt.length; i++)
        assert.ok(Math.abs(fresh[i] - alt[i]) <= 0.01, `point ${i}: ${fresh[i]} instead of ${alt[i]}`);
    });
  }

  await t.test('a used copy follows the used price', async () => {
    await db.run(`UPDATE set_acquisitions SET condition = 'U'`);
    await db.run(`UPDATE price_cache SET condition = 'U'`);
    const alt = await comparisonVersion(setQty, 'U', 'max', marketValue);
    const fresh = (await financeOverview(u1, [u1, u2], 'max')).chart.points.map(p => p.value);
    // Sets 11–30 have no used history and follow the new one (the valuation's fallback).
    const fallback = await comparisonVersion(
      Object.fromEntries(Object.entries(setQty).filter(([sn]) => Number(sn.slice(0, 5)) > 10010)),
      'N',
      'max',
      0,
    );
    const expected = alt.map((v, i) => (i === alt.length - 1 ? v : Math.round((v + fallback[i]) * 100) / 100));
    assert.equal(fresh.length, expected.length);
    for (let i = 0; i < expected.length; i++)
      assert.ok(Math.abs(fresh[i] - expected[i]) <= 0.01, `point ${i}: ${fresh[i]} instead of ${expected[i]}`);
    await db.run(`UPDATE set_acquisitions SET condition = 'N'`);
    await db.run(`UPDATE price_cache SET condition = 'N'`);
  });

  await t.test('without price history the curve is the market value alone', async () => {
    await db.run('DELETE FROM price_history');
    const r = await financeOverview(u1, [u1, u2], 'max');
    assert.deepEqual(
      r.chart.points.map(p => p.value),
      [marketValue],
    );
    assert.equal(r.chart.enough_history, false);
    await db.run('DELETE FROM price_cache');
    const empty = await financeOverview(u1, [u1, u2], 'max');
    assert.deepEqual(empty.chart.points, []);
  });

  // The pool stays open — the second test in this file keeps working on
  // the same schema and closes it at the end.
});

test('one price entry per set, condition, currency and day', { concurrency: 1 }, async t => {
  const db2 = testData();
  try {
    await db2.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }

  await t.test('duplicate entries of the same day are rejected', async () => {
    await db2.run(`INSERT INTO price_history (set_number,condition,currency_code,avg_price,qty_avg_price)
                   VALUES ('99999-1','N','CHF',10,10)`);
    // Exactly the clause that used to run into nothing: without a matching
    // unique index it silently created a second row.
    await db2.run(`INSERT INTO price_history (set_number,condition,currency_code,avg_price,qty_avg_price)
                   VALUES ('99999-1','N','CHF',99,99) ON CONFLICT DO NOTHING`);
    const n = await db2.get(`SELECT COUNT(*)::int c FROM price_history WHERE set_number='99999-1'`);
    assert.equal(n.c, 1, 'second row for the same day created — ON CONFLICT does not apply');
  });

  await t.test('a different condition on the same day is allowed', async () => {
    await db2.run(`INSERT INTO price_history (set_number,condition,currency_code,avg_price,qty_avg_price)
                   VALUES ('99999-1','U','CHF',8,8) ON CONFLICT DO NOTHING`);
    const n = await db2.get(`SELECT COUNT(*)::int c FROM price_history WHERE set_number='99999-1'`);
    assert.equal(n.c, 2, 'New and used must be allowed side by side');
  });

  await t.test('cleanup removes old rows — including the old snapshots', async () => {
    // The exception for '__portfolio__<id>' was dropped in an earlier round: the
    // snapshots no longer exist, and rows from the time before should
    // be removed by the retention period like everything else. An exception that
    // protects nothing any more only holds on to data.
    const { deleteOldPrices } = _req('src/finances/priceHistory.js');
    await db2.run(`INSERT INTO price_history (set_number,condition,currency_code,avg_price,qty_avg_price,recorded_at)
                   VALUES ('88888-1','N','CHF',5,5, NOW() - INTERVAL '4000 days'),
                          ('__portfolio__1','N','CHF',7,7, NOW() - INTERVAL '4000 days')`);
    environment({ PRICE_HISTORY_KEEP_DAYS: '1095' });
    const route = await deleteOldPrices();
    assert.ok(route >= 2, `not everything removed: ${route}`);
    for (const sn of ['88888-1', '__portfolio__1'])
      assert.equal(
        (await db2.get(`SELECT COUNT(*)::int c FROM price_history WHERE set_number=$1`, [sn])).c,
        0,
        `old row ${sn} was left behind`,
      );
  });

  await t.test('PRICE_HISTORY_KEEP_DAYS=0 switches cleanup off', async () => {
    const { deleteOldPrices } = _req('src/finances/priceHistory.js');
    await db2.run(`INSERT INTO price_history (set_number,condition,currency_code,avg_price,qty_avg_price,recorded_at)
                   VALUES ('77777-1','N','CHF',5,5, NOW() - INTERVAL '4000 days')`);
    environment({ PRICE_HISTORY_KEEP_DAYS: '0' });
    assert.equal(await deleteOldPrices(), 0);
    assert.equal((await db2.get(`SELECT COUNT(*)::int c FROM price_history WHERE set_number='77777-1'`)).c, 1);
    environment({ PRICE_HISTORY_KEEP_DAYS: undefined });
  });

  await db2.pool.end().catch(() => {});
});

test('mail sending never switches off certificate verification', () => {
  // Behavior: test/smtp-tls-festnageln-db.test.js. Here only the ban in the source text.
  const fs = require('node:fs');
  const path = require('node:path');
  const { ROOT, withoutComments } = require('./helpers/sources');
  const src = withoutComments(fs.readFileSync(path.join(ROOT, 'src/mail/transport.ts'), 'utf8'));
  assert.doesNotMatch(
    src,
    /rejectUnauthorized:\s*(false|!)/,
    'Certificate check can be switched off — SMTP credentials and reset links would go over an unverified connection',
  );
});
