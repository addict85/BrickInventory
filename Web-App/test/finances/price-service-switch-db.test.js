/**
 * After a switch of the price service the history goes on: what the other service recorded before stays in the
 * dialogs and in the value curve, while today's price, the gain and the change of the day come from the one in use.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  dailyPricesForSet() only from the service in use → red: “the set keeps its history”
 *   B  the service in use no longer first on a day with both → red: same test
 *   C  the first market price of either service as the basis of the gain → red: “a gain within one service”
 *   D  basisOf() with positions that have no price today → red: “an item without a price at the new service”
 *   E  the change of the day read from both services → red: “the change of the day within one service”
 *   F  only prices of the figure's own kind (estimate or not) in CURVES → red: “an estimate before the switch”
 *   G  the other service not named → red: “the set keeps its history”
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
const SET = `psw${P}-1`;
const FRESH = `psw${P}n-1`;
const UNKNOWN = `psw${P}u-1`;
const FIG = `psw${P}f`;
const PART = `psw${P}p`;

/** Prices as [days ago, price], and with `now` the cached one of today.
 * @param {string} table @param {Record<string, string | number | boolean>} item @param {string} source
 * @param {[number, number][]} rows @param {number} [now] */
async function priced(table, item, source, rows, now) {
  const names = [...Object.keys(item), 'condition', 'currency_code', 'source', 'avg_price', 'qty_avg_price'];
  const values = [...Object.values(item), 'N', 'CHF', source];
  const slots = [...values.map((_, i) => `$${i + 1}`), `$${values.length + 1}`, `$${values.length + 1}`];
  for (const [days, price] of rows)
    await db.run(
      `INSERT INTO ${table}_history (${names}, recorded_at)
       VALUES (${slots}, NOW() - make_interval(days => $${values.length + 2}))`,
      [...values, price, days],
    );
  if (now !== undefined)
    await db.run(`INSERT INTO ${table}_cache (${names}, fetched_at) VALUES (${slots}, NOW())`, [...values, now]);
}

test('a switch of the price service', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  const { setGlobalSetting } = _req('src/settings/settings.js');

  /** An account in francs, and its way to the API. @param {string} name */
  async function account(name) {
    const { id: uid } = await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [
      name,
    ]);
    await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
    const { base } = testServer(_req, { session: { userId: uid, username: name }, t });
    /** @returns {Promise<any>} */
    const get = async (/** @type {string} */ p) => await (await fetch(`${base}/api/v2${p}`)).json();
    return { uid, get };
  }
  const valuesOf = (/** @type {any} */ o) => o.chart.points.map((/** @type {{ value: number }} */ p) => p.value);
  const pricesOf = (/** @type {any[]} */ rows) => rows.map(r => r.avg_price);
  const { uid, get } = await account(`psw_${P}`);

  await inv.holdsSet(db, uid, SET, 1);
  /** @type {[number, number][]} */
  const ofBrickLink = [
    [100, 180],
    [5, 200],
    [2, 210],
  ];
  /** @type {[number, number][]} */
  const ofBrickOwl = [
    [2, 99],
    [1, 98],
  ];
  // BrickLink's row of the day with both is written last: the service decides, not the hour.
  await priced('price', { set_number: SET }, 'brickowl', ofBrickOwl, 100);
  await priced('price', { set_number: SET }, 'bricklink', ofBrickLink, 210);
  await setGlobalSetting('price_service', 'brickowl');

  await t.test('the set keeps its history', async () => {
    const h = await get(`/sets/${SET}/price-history`);
    assert.deepEqual(pricesOf(h.history_new), [180, 200, 99, 98]);
    assert.equal(h.current.N.avg_price, 100, "today's price is the chosen service's");
    assert.deepEqual([h.price_service, h.older_price_service], ['brickowl', 'bricklink']);
    assert.ok(!('chosen' in h.history_new[0]), 'the mark stays inside');
    assert.deepEqual(valuesOf(await get('/finance/overview?period=week')), [200, 99, 98, 100]);
    const whole = await get('/finance/overview?period=max');
    assert.equal(valuesOf(whole)[0], 180);
    assert.equal(whole.older_price_service, 'bricklink');
  });

  await t.test('a gain within one service', async () => {
    // Without a purchase price the first one of the same service is the basis: 99 to 100, not 180 to 100.
    assert.equal((await get(`/sets/${SET}/price-history`)).pnl_percent, 1);
  });

  await t.test('the change of the day within one service', async () => {
    // The first day after the switch: yesterday's price is BrickLink's, which says nothing about today.
    const other = await account(`psw_${P}n`);
    await inv.holdsSet(db, other.uid, FRESH, 1);
    /** @type {[number, number][]} */
    const months = [70, 40, 1].map(days => [days, 200]);
    await priced('price', { set_number: FRESH }, 'bricklink', months, 200);
    await priced('price', { set_number: FRESH }, 'brickowl', [[0, 100]], 100);
    for (const period of ['week', 'max']) {
      const o = await other.get(`/finance/overview?period=${period}`);
      assert.equal(valuesOf(o)[0], 200, period);
      assert.equal(o.day_change, null, `${period}: ${JSON.stringify(o.day_change)}`);
    }
  });

  await t.test('an item without a price at the new service', async () => {
    const before = valuesOf(await get('/finance/overview?period=week'));
    await inv.holdsSet(db, uid, UNKNOWN, 1);
    await priced('price', { set_number: UNKNOWN }, 'bricklink', [[2, 1000]], 1000);
    assert.deepEqual(valuesOf(await get('/finance/overview?period=week')), before, 'no loss of 1000 at the end');
    assert.deepEqual(pricesOf((await get(`/sets/${UNKNOWN}/price-history`)).history_new), [1000]);
  });

  await t.test('an estimate before the switch', async () => {
    const before = valuesOf(await get('/finance/overview?period=week'));
    await inv.holdsMinifig(db, uid, FIG, { quantity: 1 });
    await priced('minifig_price', { fig_number: FIG, estimated: true }, 'bricklink', [[5, 4]]);
    await priced('minifig_price', { fig_number: FIG }, 'brickowl', [], 9);
    const after = valuesOf(await get('/finance/overview?period=week'));
    assert.equal(after[0] - before[0], 4, 'the estimate is the history of the figure');
    assert.equal(after.at(-1) - before.at(-1), 9);
    assert.deepEqual(pricesOf((await get(`/minifigs/${FIG}/price-history`)).history_new), [4]);
  });

  await t.test('parts, and back again', async () => {
    await inv.holdsPart(db, uid, PART, { quantity: 1 });
    await priced('part_price', { part_number: PART, color_id: 0 }, 'bricklink', [[5, 1]], 1);
    await priced('part_price', { part_number: PART, color_id: 0 }, 'brickowl', [[1, 3]], 3);
    for (const [service, older] of [
      ['brickowl', 'bricklink'],
      ['bricklink', 'brickowl'],
    ]) {
      await setGlobalSetting('price_service', service);
      const h = await get(`/parts/${PART}/0/price-history`);
      assert.deepEqual([pricesOf(h.history_new), h.older_price_service], [[1, 3], older], service);
    }
  });
});
