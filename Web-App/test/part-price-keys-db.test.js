/**
 * The market price of a manually captured part reaches the detail window.
 *
 * Counter-check: priceHistoryPart() (src/finances/priceHistory.ts) looks up prices under the user's colour id → red “prices are under the BrickLink number, acquisitions under the Rebrickable number”.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('./helpers/db');

test('prices are under the BrickLink number, acquisitions under the Rebrickable number', async t => {
  const db = testData();
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }

  const ph = _req('src/finances/priceHistory.js');
  const u = await db.get(
    `INSERT INTO users (username, password_hash) VALUES ('t_'||floor(random()*1e9),'x') RETURNING id`,
  );
  // Account currency like the queried one: another one would be converted (migration 0077).
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [u.id]);

  // The owner's situation recreated: the BrickLink number differs, the color too.
  // Since migration 0037 the mapping stands in bl_mapping (type, rb_id, bl_id).
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bl_id) VALUES ('part','31000','bl31000')
     ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO rb_colors (id, name, bl_color_id) VALUES (1,'Blue',7)
     ON CONFLICT (id) DO UPDATE SET bl_color_id = 7`,
  );

  // Acquisition with Rebrickable key …
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price, condition)
     VALUES ($1,'31000',1,2,'0.11','U')`,
    [u.id],
  );
  // … price with BrickLink key.
  await db.run(
    `INSERT INTO part_price_cache (part_number, color_id, condition, currency_code, avg_price, qty_avg_price)
     VALUES ('bl31000',7,'U','CHF',0.13,0.13)
     ON CONFLICT (part_number,color_id,condition,currency_code) DO UPDATE SET avg_price = 0.13`,
  );

  const r = await ph.priceHistoryPart([u.id], '31000', 1, 'CHF');

  assert.ok(r.by_condition.U, 'The row for the recorded condition is missing entirely');
  assert.equal(
    r.by_condition.U.market_price,
    0.13,
    'The market price does not arrive — the query looks for it under the ' +
      'Rebrickable number, but it was written under the BrickLink number.',
  );
  assert.equal(
    r.by_condition.U.purchase_price,
    0.11,
    'The purchase price does not arrive — the acquisition is stored under the ' +
      'Rebrickable number and must NOT be translated as well.',
  );
  assert.equal(r.by_condition.U.pnl_percent, 18.2);
  assert.equal(r.by_condition.U.pnl_pct, '18.2', 'the text as in all other responses (deprecated)');

  await db.run('DELETE FROM part_acquisitions WHERE user_id = $1', [u.id]);
  await db.pool.end().catch(() => {});
});
