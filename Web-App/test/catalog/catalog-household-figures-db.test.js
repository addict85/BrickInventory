/**
 * The catalog on the real API knows the household: a set of the sub-account counts as present, and the
 * figure count is the one the set detail shows.
 *
 * Counter-checks (measured 05.11.2026, each alone):
 *   A  catalogRow() again only with the own account ID → red: “catalog: the
 *      sub-account's set is present”
 *   B  (02.12.) catalogSet() again `minifigs: m?.n || 0` → red: “catalog: the
 *      figure count is the one the set detail shows” (0 instead of 2)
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
const { holdsSet, catalogSet } = require('../helpers/inventory');

test('catalog', {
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

  await t.test("catalog: the sub-account's set is present", async () => {
    await db.run(`INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts) VALUES ('99161-1', 'Probe-Set', 2024, 1, 10)
                  ON CONFLICT (set_num) DO NOTHING`);
    await holdsSet(db, kid, '99161-1', 2);
    const r = await hole('/catalog/sets/99161-1');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.set.owned, r.body.set.owned_quantity], [true, 2]);
  });

  await t.test('catalog: the figure count is the one the set detail shows', async st => {
    // Brickset's count, no Rebrickable inventory: the wanted detail read 0 next to a set detail with 2.
    await catalogSet(db, '99162-1', { name: 'Figuren-Probe', minifigs: 2, provenance: 'csv' });
    st.after(async () => {
      await db.run("DELETE FROM set_catalog WHERE set_number = '99162-1'").catch(() => {});
      await db.run("DELETE FROM rb_sets WHERE set_num = '99162-1'").catch(() => {});
    });
    const r = await hole('/catalog/sets/99162-1');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.set.minifigs, 2);
  });
});
