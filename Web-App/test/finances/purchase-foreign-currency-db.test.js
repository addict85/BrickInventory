/**
 * A purchase in a foreign currency without an exchange rate shows its original amount and currency on the
 * real API instead of a converted price.
 *
 * Counter-checks (measured 05.11.2026, each alone):
 *   A  purchasePriceColumns() without kaufpreis_original → red: “foreign currency:
 *      amount and currency are shown”
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const db = testData();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

test('foreign currency', {
  concurrency: 1,
  timeout: 120_000,
}, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `r16s_${process.pid}`,
    KIND = `${NAME}_kind`;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, KIND]]);
  /** @param {string} n */
  const fresh = async n =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, 'x', true, true) RETURNING id`,
        [n, `${n}@example.org`],
      )
    ).id;
  const uid = await fresh(NAME),
    kid = await fresh(KIND);
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [uid, kid]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, kid]]).catch(() => {});
    await db.run(`DELETE FROM rb_sets WHERE set_num = '99161-1'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  /** @param {string} path
   * @param {{ language?: string, headers?: Record<string, string>, method?: string, body?: FormData }} [o]
   */
  const hole = async (path, o = {}) => {
    const r = await fetch(`${base}/api/v2${path}`, {
      ...o,
      headers: { 'Accept-Language': o.language || 'de', ...o.headers },
    });
    return { status: r.status, body: await r.json() };
  };

  await t.test('foreign currency: amount and currency are shown', async () => {
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '75313-1')`, [uid]);
    await db.run(
      `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, currency)
                  VALUES ($1, '75313-1', 1, 99.99, 'N', 'USD')`,
      [uid],
    );
    await db.run(`DELETE FROM exchange_rates WHERE currency = 'USD'`).catch(() => {});
    const r = await hole('/finance/valuation');
    const set = r.body.sets.find((/** @type {{ set_number: unknown }} */ s) => s.set_number === '75313-1');
    assert.ok(set, JSON.stringify(r.body.sets.map((/** @type {{ set_number: unknown }} */ s) => s.set_number)));
    const [a] = set.acquisitions;
    assert.deepEqual(
      [a.purchase_price, a.purchase_total, a.original_purchase_price, a.original_purchase_total, a.purchase_currency],
      [null, null, 99.99, 99.99, 'USD'],
    );
  });
});
