/**
 * price_curves holds what the value curve reads of the price histories (migrations 0314 and 0323): the first price,
 * the last one of every month and the last weeks by day. Triggers keep it, so here every kind of write runs, and after each
 * one the table must say what the history itself says; then the overview's curve and day change over it.
 *
 * Counter-checks (each alone):
 *   A  the appended price does not replace the month's last one (`kept` without the month comparison) → red:
 *      “every kind of write” at “today's price of a known item”
 *   B  an insert only appends, without the rebuild for the rest → red: same test at “several prices at once”
 *   C  a deleted row is looked for in the months only, not among the last weeks → red: same test at
 *      “a price of the last weeks deleted”
 *   D  no trigger for updates → red: same test at “a price corrected”
 *   E  price_curves_rebuild() without locking the rows first → red: “a writer that had to wait”
 *   F  a history of one month read from price_curves instead of the history → red: “the curve and the day
 *      change” at “one month only, by day”
 *   G  the last week not filtered to seven days → red: same test at “the change since the day before”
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
const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));

const db = S.testData();
const P = process.pid;

/** The three histories, each with the columns that name an item. */
const KINDS = [
  { kind: 'set', table: 'price_history', columns: ['set_number'], of: (/** @type {string} */ n) => [n] },
  {
    kind: 'part',
    table: 'part_price_history',
    columns: ['part_number', 'color_id'],
    of: (/** @type {string} */ n) => [n, 5],
  },
  {
    kind: 'fig',
    table: 'minifig_price_history',
    columns: ['fig_number', 'estimated'],
    of: (/** @type {string} */ n) => [n, true],
  },
];

/** What price_curves must hold for one item, from its history alone. @param {any[]} rows */
function expected(rows) {
  const priced = rows.filter(r => r.price > 0);
  const [first] = priced;
  if (!first) return [];
  const months = new Map(priced.map(r => [r.month, r]));
  const recent = priced.filter(r => r.recent);
  const at = (/** @type {any[]} */ list) => list.map(r => r.at);
  const price = (/** @type {any[]} */ list) => list.map(r => Number(r.price));
  return [
    {
      first: [first.at, Number(first.price)],
      months: [at([...months.values()]), price([...months.values()])],
      recent: [at(recent), price(recent)],
    },
  ];
}

test('price_curves follows the price histories', { concurrency: 1, timeout: 90_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end());

  for (const { kind, table, columns, of } of KINDS) {
    const ITEM = `pcv${P}${kind}`;
    const OTHER = `${ITEM}2`;
    const named = columns.map((c, i) => `${c} = $${i + 1}`).join(' AND ');
    const all = [...columns, 'condition', 'currency_code', 'avg_price', 'recorded_at'].join(', ');
    const values = columns.map((_, i) => `$${i + 1}`).join(', ');
    /** Prices of an item `days` ago at noon; 0 is an answer without a price. @param {[days: number, price: number][]} rows */
    const add = (rows, item = ITEM) =>
      db.run(
        `INSERT INTO ${table} (${all})
         SELECT ${values}, 'N', 'CHF', p, CURRENT_DATE + interval '12 hours' - make_interval(days => d)
           FROM unnest($${columns.length + 1}::int[], $${columns.length + 2}::numeric[]) x(d, p)`,
        [...of(item), rows.map(r => r[0]), rows.map(r => r[1])],
      );
    const on = (/** @type {number} */ days) => `recorded_at::date = CURRENT_DATE - ${days}`;
    const same = async (/** @type {string} */ step) => {
      for (const item of [ITEM, OTHER]) {
        const rows = await db.all(
          `SELECT recorded_at::text AS at, to_char(recorded_at, 'YYYY-MM') AS month, avg_price AS price,
                  recorded_at >= NOW() - interval '35 days' AS recent
             FROM ${table} WHERE ${named} ORDER BY recorded_at`,
          of(item),
        );
        const stored = await db.all(
          `SELECT first_at::text, first_price, month_at::text[], month_price, recent_at::text[], recent_price
             FROM price_curves WHERE kind = $1 AND number = $2 AND condition = 'N' AND currency_code = 'CHF'`,
          [kind, item],
        );
        assert.deepEqual(
          stored.map((/** @type {any} */ c) => ({
            first: [c.first_at, c.first_price],
            months: [c.month_at, c.month_price],
            recent: [c.recent_at, c.recent_price],
          })),
          expected(rows),
          `${step} (${kind}, ${item})`,
        );
      }
    };

    await t.test(`every kind of write (${kind})`, async () => {
      await add([[200, 0]]);
      await same('a row without a price');
      await add([[170, 10]]);
      await same('the first price');
      await add(Array.from({ length: 100 }, (_, i) => [160 - i, 20 + i]));
      await same('several prices at once');
      for (const [days, price] of [
        [33, 200],
        [3, 201],
        [2, 0],
        [1, 202],
        [0, 203],
      ]) {
        await add([[/** @type {number} */ (days), /** @type {number} */ (price)]]);
        await same("today's price of a known item");
      }
      await add([
        [31, 300],
        [180, 9],
      ]);
      await same('a price older than the last');
      await db.run(`UPDATE ${table} SET avg_price = 999 WHERE ${named} AND ${on(1)}`, of(ITEM));
      await same('a price corrected');
      await db.run(`UPDATE ${table} SET ${columns[0]} = '${OTHER}' WHERE ${named} AND ${on(3)}`, of(ITEM));
      await same('a price moved to another number');
      // Not its month's last price, which the months hold as well: on the first of a month yesterday's would be.
      const { changes } = await db.run(
        `DELETE FROM ${table} WHERE ${named} AND recorded_at = (
           SELECT max(at) FROM (
             SELECT recorded_at AS at, lead(recorded_at) OVER (ORDER BY recorded_at) AS next
               FROM ${table} WHERE ${named} AND avg_price > 0) r
            WHERE at >= NOW() - interval '35 days' AND date_trunc('month', next) = date_trunc('month', at))`,
        of(ITEM),
      );
      assert.equal(changes, 1);
      await same('a price of the last weeks deleted');
      await db.run(`DELETE FROM ${table} WHERE ${named} AND recorded_at < NOW() - interval '100 days'`, of(ITEM));
      await same('the oldest prices deleted');
      await db.run(`DELETE FROM ${table} WHERE ${named}`, of(ITEM));
      await same('the whole history deleted');
      await db.run(`TRUNCATE ${table}`);
      await same('the table emptied');
    });
  }

  await t.test('a writer that had to wait sees what the other one wrote', async () => {
    // Parts: writers of a set's prices already wait for each other at the noted changes (list_changes_global).
    const PART = `pcv${P}w`;
    const add = `INSERT INTO part_price_history (part_number, condition, currency_code, avg_price, recorded_at) VALUES ($1, 'N', 'CHF', $2, NOW() - make_interval(days => $3))`;
    for (const days of [70, 40, 10]) await db.run(add, [PART, 100 + days, days]);
    const [one, two] = [1, 2].map(() => new Client({ connectionString: process.env.DATABASE_URL }));
    await Promise.all([one.connect(), two.connect()]);
    try {
      await one.query('BEGIN');
      await one.query(add, [PART, 500, 0]);
      const waiting = two.query(`DELETE FROM part_price_history WHERE part_number = $1 AND avg_price = 110`, [PART]);
      for (let blocked = false; !blocked; )
        ({ blocked } = await db.get('SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted) AS blocked'));
      await one.query('COMMIT');
      await waiting;
    } finally {
      await Promise.all([one.end(), two.end()]);
    }
    const { recent_price: recent } = await db.get('SELECT recent_price FROM price_curves WHERE number = $1', [PART]);
    assert.deepEqual(recent, [500], 'a writer that had to wait');
  });

  await t.test('the curve and the day change of the overview', async () => {
    const SET = `pcv${P}o-1`;
    const NAME = `pcv_${P}`;
    const { id: uid } = await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [
      NAME,
    ]);
    t.after(() => db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {}));
    await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
    await inv.holdsSet(db, uid, SET, 1, { price: 90 });
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, avg_price) VALUES ($1, 'N', 'CHF', 130)`,
      [SET],
    );
    const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
    /** @returns {Promise<any>} */
    const overview = async (/** @type {string} */ period) =>
      await (await fetch(`${base}/api/v2/finance/overview?period=${period}`)).json();
    const valuesOf = (/** @type {any} */ o) => o.chart.points.map((/** @type {{ value: number }} */ p) => p.value);

    // Three days of one month long past: price_curves keeps only the last of them.
    await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price, recorded_at)
       SELECT $1, 'N', 'CHF', 100 + d, date_trunc('month', NOW()) - interval '3 months' + make_interval(days => d, hours => 12)
         FROM generate_series(1, 3) d`,
      [SET],
    );
    const past = await overview('max');
    assert.equal(past.chart.resolution, 'day');
    assert.deepEqual(valuesOf(past), [101, 102, 103, 130], 'one month only, by day');

    // Beyond the week, within it, and today, which is not the day before.
    for (const [days, price] of [
      [20, 110],
      [5, 120],
      [0, 129],
    ])
      await db.run(
        `INSERT INTO price_history (set_number, condition, currency_code, avg_price, recorded_at)
         VALUES ($1, 'N', 'CHF', $2, NOW() - make_interval(days => $3))`,
        [SET, price, days],
      );
    const week = await overview('week');
    assert.deepEqual(valuesOf(week), [120, 130], 'the change since the day before');
    assert.equal(week.day_change.amount, 10);
    for (const period of ['month', 'year', 'max'])
      assert.deepEqual(
        (await overview(period)).day_change,
        week.day_change,
        `the change since the day before (${period})`,
      );

    // Without a price of the last week there is no day before.
    await db.run(`DELETE FROM price_history WHERE set_number = $1 AND avg_price IN (120, 129)`, [SET]);
    for (const period of ['week', 'year', 'max'])
      assert.equal((await overview(period)).day_change, null, `the change since the day before (${period}, none)`);
  });
});
