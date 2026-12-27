/**
 * PUT /sets/:setNumber on the newest purchase: price and condition are written together or not at all, a cleared
 * price becomes the market price of the condition the purchase has afterwards, and price and condition sent
 * along with a quantity (older apps do) are named in the answer because they are not written.
 *
 * Counter-checks (each alone):
 *   A  changeNewestPurchase() writing over `sk` instead of `t` → red: “half an edit …” (price 50, condition N)
 *   B  the market price asked for the stored condition → red: “a cleared price …” (100 instead of 60)
 *   C  `ignored` left out of the answer → red: “with a quantity …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet } = require('../helpers/inventory');
const db = testData();
const SN = '92110-1';

test('changing the newest purchase of a set', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const uid = (
    await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [`chg-${process.pid}`])
  ).id;
  t.after(async () => {
    await db.run('DROP TRIGGER IF EXISTS refuse_used ON set_acquisitions');
    await db.run('DELETE FROM users WHERE id=$1', [uid]);
    await db.pool.end().catch(() => {});
  });
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1,'currency','CHF')`, [uid]);
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price)
     VALUES ($1,'N','CHF',100,100), ($1,'U','CHF',60,60)`,
    [SN],
  );
  await holdsSet(db, uid, SN, 1, { price: 20 });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const put = async (/** @type {object} */ body) => {
    const r = await fetch(`${base}/api/v2/sets/${SN}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  const newest = () =>
    db.get(
      `SELECT purchase_price::float8 AS price, condition FROM set_acquisitions
        WHERE user_id=$1 AND set_number=$2 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [uid, SN],
    );

  await t.test('half an edit does not remain', async () => {
    await db.run(`CREATE FUNCTION refuse_used() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'refused by the test'; END $$`);
    await db.run(`CREATE TRIGGER refuse_used BEFORE UPDATE OF condition ON set_acquisitions
      FOR EACH ROW WHEN (NEW.condition = 'U') EXECUTE FUNCTION refuse_used()`);
    assert.equal((await put({ purchase_price: 50, condition: 'U' })).status, 500);
    assert.deepEqual(await newest(), { price: 20, condition: 'N' });
    await db.run('DROP TRIGGER refuse_used ON set_acquisitions');
    assert.equal((await put({ purchase_price: 50, condition: 'U' })).status, 200);
    assert.deepEqual(await newest(), { price: 50, condition: 'U' });
  });

  await t.test('a cleared price is the market price of the new condition', async () => {
    await put({ purchase_price: 50, condition: 'N' });
    assert.equal((await put({ purchase_price: null, condition: 'U' })).status, 200);
    assert.deepEqual(await newest(), { price: 60, condition: 'U' });
  });

  await t.test('with a quantity, price and condition are named as not written', async () => {
    const r = await put({ quantity: 2, purchase_price: 1, condition: 'N' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.ignored, ['purchase_price', 'condition']);
    assert.equal(r.body.quantity, 2);
    assert.deepEqual(await newest(), { price: 60, condition: 'U' });
    assert.equal((await put({ quantity_delta: 1 })).body.ignored, undefined);
  });
});
