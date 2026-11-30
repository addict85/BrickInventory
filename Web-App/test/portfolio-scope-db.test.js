/**
 * The portfolio curve belongs to the CHOSEN account, not to the viewer.
 *
 * Counter-checks (carried out):
 *   A  in profitLossSnapshot() `viewerId` used as scope instead of `idsChoice` → red: both
 *      curves become the same.
 *   B  repository/profitLoss.ts setsWithEntries() grouped per account and set
 *      (GROUP BY s.user_id, s.set_number) → red: “household curve”, the shared set counts its
 *      copies twice.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('./helpers/db');
const { holdsSet } = require('./helpers/inventory');
const db = testData();

test('the portfolio curve follows the selected account', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  const MAIN = `vh-${process.pid}`,
    SUB = `vs-${process.pid}`;
  await db.run(`DELETE FROM users WHERE username IN ($1,$2)`, [MAIN, SUB]);
  await db.run(`INSERT INTO users (username,password_hash) VALUES ($1,'x'),($2,'x')`, [MAIN, SUB]);
  const mainId = (await db.get(`SELECT id FROM users WHERE username=$1`, [MAIN])).id;
  const subId = (await db.get(`SELECT id FROM users WHERE username=$1`, [SUB])).id;
  await db.run(`INSERT INTO account_links (main_user_id,sub_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [
    mainId,
    subId,
  ]);
  for (const u of [mainId, subId])
    await db.run(
      `INSERT INTO user_settings (user_id,key,value) VALUES ($1,'currency','CHF')
                  ON CONFLICT (user_id,key) DO UPDATE SET value='CHF'`,
      [u],
    );

  // Every account needs stock, otherwise no curve arises at all.
  const SN_H = `9991-${process.pid}`,
    SN_S = `9992-${process.pid}`,
    SN_X = `9993-${process.pid}`;
  await db.run(`DELETE FROM sets WHERE set_number IN ($1,$2)`, [SN_H, SN_S]);
  await holdsSet(db, mainId, SN_H, 0); // quantity 0: the acquisition behind it carries it
  await holdsSet(db, subId, SN_S, 0); // quantity 0: the acquisition behind it carries it
  // Purchase price and condition into the acquisition (migration 0032).
  await db.run(`DELETE FROM set_acquisitions WHERE set_number IN ($1,$2)`, [SN_H, SN_S]);
  await db.run(
    `INSERT INTO set_acquisitions (user_id,set_number,quantity,purchase_price,condition)
                VALUES ($1,$2,1,100,'N')`,
    [mainId, SN_H],
  );
  await db.run(
    `INSERT INTO set_acquisitions (user_id,set_number,quantity,purchase_price,condition)
                VALUES ($1,$2,1,200,'N')`,
    [subId, SN_S],
  );

  // Clearly different prices — a mix-up stands out.
  await db.run(`DELETE FROM price_history WHERE set_number IN ($1,$2)`, [SN_H, SN_S]);
  for (const [sn, basis] of /** @type {[string, number][]} */ ([
    [SN_H, 1000],
    [SN_S, 5000],
  ])) {
    for (let tag = 3; tag >= 0; tag--) {
      await db.run(
        `INSERT INTO price_history (set_number,currency_code,condition,qty_avg_price,avg_price,recorded_at)
         VALUES ($1,'CHF','N',$2,$2, NOW() - ($3 || ' days')::interval)`,
        [sn, basis + tag, String(tag)],
      );
    }
  }

  // Today's prices, and one set both accounts hold a copy of.
  await db.run(`DELETE FROM sets WHERE set_number = $1`, [SN_X]);
  for (const u of [mainId, subId]) await holdsSet(db, u, SN_X, 1, { price: 50 });
  await db.run(`DELETE FROM price_cache WHERE set_number IN ($1,$2,$3)`, [SN_H, SN_S, SN_X]);
  await db.run(
    `INSERT INTO price_cache (set_number,currency_code,condition,avg_price,qty_avg_price,fetched_at)
     VALUES ($1,'CHF','N',1000,1000,NOW()), ($2,'CHF','N',5000,5000,NOW()), ($3,'CHF','N',100,100,NOW())`,
    [SN_H, SN_S, SN_X],
  );

  const { financeOverview } = _req('src/finances/overview.js');
  const curve = async uids => {
    // The viewer is ALWAYS the main account — that is exactly what this is about.
    const r = await financeOverview(mainId, uids, 'week');
    return r.chart.points.map(p => p.value);
  };

  try {
    const own = await curve([mainId]);
    const foreign = await curve([subId]);

    assert.ok(own.length && foreign.length, 'both curves must have points');
    assert.ok(
      own[own.length - 1] >= 1000 && own[own.length - 1] < 2000,
      `the own curve must show the own stock, was: ${own.join(',')}`,
    );
    assert.ok(
      foreign[foreign.length - 1] >= 5000,
      `the sub-account's curve must show its stock, was: ${foreign.join(',')} — ` +
        'with the same values as above the scope depends on the viewer again',
    );
    assert.notDeepEqual(own, foreign, 'Both accounts return the same curve — then the filter has no effect');
    // The household: the shared set counts with both copies, once each.
    const both = await curve([mainId, subId]);
    assert.equal(both.at(-1), 1000 + 5000 + 2 * 100, `household curve: ${both.join(',')}`);
  } finally {
    await db.run(`DELETE FROM users WHERE username IN ($1,$2)`, [MAIN, SUB]).catch(() => {});
    await db.run(`DELETE FROM price_history WHERE set_number IN ($1,$2)`, [SN_H, SN_S]).catch(() => {});
    await db.run(`DELETE FROM price_cache WHERE set_number IN ($1,$2,$3)`, [SN_H, SN_S, SN_X]).catch(() => {});
    await db.run(`DELETE FROM sets WHERE set_number IN ($1,$2,$3)`, [SN_H, SN_S, SN_X]).catch(() => {});
    await db.pool.end().catch(() => {});
  }
});
