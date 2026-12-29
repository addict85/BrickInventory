/**
 * Market price and price history for HOUSEHOLD sets — against real routes.
 *
 * Counter-check (performed): scopeIds in the price route replaced by the
 * bare ID again → the 404 step here turns red.
 * Counter-check (performed): pnl_amount in setPrice() as market + purchase instead of
 * market − purchase → red at "market minus the sub-account's purchase price" (40.7 instead of 4.3).
 * Counter-check: `bricklink_access: true` fixed in the price-history route → red at "without a BrickLink key …".
 *
 * Prerequisite: test DB via TEST_DATABASE_URL (migrations for
 * account_links). Without DB: skip.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet } = require('../helpers/inventory');
const db = testData();

test('the main account sees market price and history of a sub-account set', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;
  // account_links comes from the migrations, not from initSchema
  // (pattern as in test/household/household-db.test.js).
  const mc = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(mc);
  } finally {
    mc.release();
  }

  const MAIN = 'hhprice-haupt',
    SUB = 'hhprice-sub',
    SET = '42200-1';
  await db.run(`DELETE FROM users WHERE username IN ($1,$2)`, [MAIN, SUB]);
  await db.run(`INSERT INTO users (username,password_hash) VALUES ($1,'x'),($2,'x')`, [MAIN, SUB]);
  const mainId = (await db.get(`SELECT id FROM users WHERE username=$1`, [MAIN])).id;
  const subId = (await db.get(`SELECT id FROM users WHERE username=$1`, [SUB])).id;
  await db.run(`INSERT INTO account_links (main_user_id,sub_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [
    mainId,
    subId,
  ]);
  await db.run(
    `INSERT INTO user_settings (user_id,key,value) VALUES ($1,'currency','CHF')
                ON CONFLICT (user_id,key) DO UPDATE SET value='CHF'`,
    [mainId],
  );
  // In the household one currency applies (src/household/household.ts) — also for the sub-account.
  await db.run(
    `INSERT INTO user_settings (user_id,key,value) VALUES ($1,'currency','CHF')
                ON CONFLICT (user_id,key) DO UPDATE SET value='CHF'`,
    [subId],
  );

  await db.run(`DELETE FROM sets WHERE set_number=$1`, [SET]);
  await db.run(`DELETE FROM price_history WHERE set_number=$1`, [SET]);
  // The set belongs to the SUB-ACCOUNT — as in the screenshot.
  await holdsSet(db, subId, SET, 0); // Quantity 0: the entry behind it carries it
  await db.run(
    `INSERT INTO set_acquisitions (user_id,set_number,purchase_price,condition,quantity) VALUES ($1,$2,18.20,'U',1)`,
    [subId, SET],
  );
  await db.run(
    `INSERT INTO price_cache (set_number,condition,currency_code,min_price,avg_price,max_price,qty_avg_price,total_quantity,fetched_at)
                VALUES ($1,'U','CHF',15,22.50,30,23,4,NOW())
                ON CONFLICT (set_number,condition,currency_code,source) DO UPDATE SET avg_price=22.50, fetched_at=NOW()`,
    [SET],
  );
  await db.run(
    `INSERT INTO price_history (set_number,condition,currency_code,avg_price,qty_avg_price,recorded_at)
                SELECT $1,'U','CHF',20+d*0.1,20,(CURRENT_DATE-d)::timestamptz FROM generate_series(1,10) d`,
    [SET],
  );

  // The viewer is the MAIN ACCOUNT.
  const { base, srv } = testServer(_req, { session: { userId: mainId, username: MAIN, isAdmin: false }, t });

  try {
    // 1. The actual finding: the price route must no longer give 404.
    let r = await fetch(`${base}/api/v2/sets/${SET}/price`);
    assert.equal(r.status, 200, 'The price route must find the household set (previously: 404 Set not found)');
    let j = await r.json();
    assert.equal(parseFloat(j.avg_price), 22.5, 'the CHF cache price must arrive');
    assert.ok(!j.no_price, 'no no_price — that was exactly the empty market price in the app');
    assert.equal(j.pnl_amount, 4.3, "market minus the sub-account's purchase price (22.50 − 18.20)");

    // 2. History: chart points AND by_condition with the sub-account's purchase price.
    r = await fetch(`${base}/api/v2/sets/${SET}/price-history`);
    assert.equal(r.status, 200);
    j = await r.json();
    const points = (j.chart?.values || []).reduce(
      (/** @type {number} */ a, /** @type {{ values?: unknown[] }} */ s) => a + (s.values || []).length,
      0,
    );
    assert.ok(points >= 10, `the chart needs the history points (got: ${points})`);
    assert.ok(j.by_condition?.U, 'by_condition.U must exist — the acquisition of the sub-account counts');
    assert.equal(parseFloat(j.by_condition.U.purchase_price), 18.2, 'Purchase price of the sub-account');
    assert.equal(parseFloat(j.by_condition.U.market_price), 22.5);
    // The set detail replaces the alert fields with a sentence when no market price can ever arrive.
    const { setGlobalSetting } = _req('src/settings/settings.js');
    const access = async () =>
      (await (await fetch(`${base}/api/v2/sets/${SET}/price-history`)).json()).bricklink_access;
    await setGlobalSetting('bricklink_consumer_key', '');
    assert.equal(await access(), false, 'without a BrickLink key the detail must learn that alerts cannot fire');
    await setGlobalSetting('bricklink_consumer_key', 'schluessel');
    assert.equal(await access(), true, 'with a BrickLink key the alert fields stay');
    await setGlobalSetting('bricklink_consumer_key', '');

    // 3. The same logic on the web app path (shared helper).
    r = await fetch(`${base}/api/finance/price-history/${SET}`);
    if (r.status === 404) {
      // Check the path shape without guessing the web app route: query variant.
      r = await fetch(`${base}/api/finance/price-history?set=${SET}`);
    }
    if (r.status === 200) {
      j = await r.json();
      assert.ok(j.by_condition?.U, 'the web app route also delivers by_condition.U for the household set');
    }
  } finally {
    await db.run(`DELETE FROM users WHERE username IN ($1,$2)`, [MAIN, SUB]).catch(() => {});
    await db.run(`DELETE FROM sets WHERE set_number=$1`, [SET]).catch(() => {});
    await db.run(`DELETE FROM price_history WHERE set_number=$1`, [SET]).catch(() => {});
    await db.run(`DELETE FROM price_cache WHERE set_number=$1`, [SET]).catch(() => {});
    await new Promise(r2 => srv.close(r2));
    await db.pool.end().catch(() => {});
  }
});
