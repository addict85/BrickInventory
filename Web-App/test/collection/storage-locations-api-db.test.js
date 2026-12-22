/**
 * On the real API /v2/storage/locations also delivers empty storage locations, while the filter source
 * /v2/storage only names occupied ones.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the locations route joins the sets (only occupied places) → red: “storage locations: stock with
 *      empty places …”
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
const { holdsSet } = require('../helpers/inventory');

test('storage locations', {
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

  await t.test('storage locations: stock with empty places, filter only occupied ones', async () => {
    const empty = (
      await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Dachboden Kiste 3') RETURNING id`, [uid])
    ).id;
    const occupied = (
      await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Keller Regal A') RETURNING id`, [uid])
    ).id;
    await holdsSet(db, uid, '10294-1', 1, { price: 100 });
    await db.run('UPDATE sets SET storage_id = $2 WHERE user_id = $1', [uid, occupied]);
    const stockList = await hole('/storage/locations');
    assert.deepEqual(stockList.body.locations.map((/** @type {{ name: unknown }} */ o) => o.name).sort(), [
      'Dachboden Kiste 3',
      'Keller Regal A',
    ]);
    const filter = await hole('/storage');
    assert.deepEqual(
      filter.body.locations.map((/** @type {{ location: unknown }} */ o) => o.location),
      ['Keller Regal A'],
    );
    assert.ok(empty > 0);
  });
});
