/**
 * Which conditions the price chart draws: the acquired ones in the detail of a set, part or figure, new and used
 * on the wishlist, and the price run fetches both prices for a wanted set, since the chart only reads the cache.
 *
 * Counter-checks:
 *   A  statesForHistory() with ['N'] instead of ['N', 'U'] → red: “a set nobody owns shows new and used”
 *   B  `both` ignored in statesForHistory() → red: “the wishlist shows both, also for an owned set”
 *   C  statesForHistory() always both → red: “a detail draws the acquired conditions”
 *   D  desiredStates() with the wanted condition only → red: “the price run fetches both for a wanted set”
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
const OWNED = `pcc${P}-1`;
const MIXED = `pcc${P}m-1`;
const WANTED = `pcc${P}w-1`;

test('conditions of the price chart', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  const { id: uid } = await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [
    `pcc_${P}`,
  ]);
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
  const { base } = testServer(_req, { session: { userId: uid, username: `pcc_${P}` }, t });
  /** @returns {Promise<string[]>} */
  const drawn = async (/** @type {string} */ sn, query = '') => {
    const answer = await (await fetch(`${base}/api/v2/sets/${sn}/price-history${query}`)).json();
    return answer.chart.values.map((/** @type {{ name: string }} */ v) => v.name);
  };

  await inv.holdsSet(db, uid, OWNED, 1);
  await inv.holdsSet(db, uid, MIXED, 1);
  await db.run(`INSERT INTO set_acquisitions (user_id, set_number, quantity, condition) VALUES ($1, $2, 1, 'U')`, [
    uid,
    MIXED,
  ]);
  for (const sn of [OWNED, MIXED, WANTED])
    for (const [condition, price] of [
      ['N', 100],
      ['U', 60],
    ])
      await db.run(
        `INSERT INTO price_history (set_number, condition, currency_code, source, avg_price, qty_avg_price, recorded_at)
         VALUES ($1, $2, 'CHF', 'bricklink', $3, $3, NOW() - INTERVAL '1 day')`,
        [sn, condition, price],
      );
  await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, $2, 'U')`, [uid, WANTED]);

  await t.test('a detail draws the acquired conditions', async () => {
    assert.deepEqual(await drawn(OWNED), ['N']);
    assert.deepEqual(await drawn(MIXED), ['N', 'U']);
  });

  await t.test('a set nobody owns shows new and used', async () => {
    assert.deepEqual(await drawn(WANTED), ['N', 'U']);
  });

  await t.test('the wishlist shows both, also for an owned set', async () => {
    assert.deepEqual(await drawn(OWNED, '?conditions=all'), ['N', 'U']);
  });

  await t.test('the price run fetches both for a wanted set', async () => {
    const { financeReadModel } = _req('src/wanted/repository/financeReadModel.js');
    const rows = await financeReadModel(db).desiredStates(uid, [WANTED]);
    assert.deepEqual(rows.map((/** @type {{ c: string }} */ r) => r.c).sort(), ['N', 'U']);
  });
});
