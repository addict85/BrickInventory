/**
 * The trash keeps a part's colour apart from its name on the real API, also for older entries that stored
 * „name · colour“.
 *
 * Counter-checks (measured 05.11.2026, each alone):
 *   A  (02.12.) entries() in repository/trash.ts returns t.label unchanged again → red:
 *      “trash: the colour comes apart from the name” (label „Brick 2 x 4 · Black“)
 *   B  (02.12.) LABEL.teil again with the colour (concat_ws with PART.colorName) → red: same
 *      test (the new part's label carries „Black“)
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

test('trash labels', {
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

  await t.test('trash: the colour comes apart from the name', async st => {
    // Older entries stored „name · English colour“; new ones store the name alone.
    await db.run(
      "INSERT INTO rb_colors (id, name, rgb, is_trans) VALUES (0, 'Black', '05131D', 'f') ON CONFLICT (id) DO NOTHING",
    );
    await db.run(
      "INSERT INTO part_catalog (part_number, part_name) VALUES ('99163', 'Brick 2 x 4') ON CONFLICT DO NOTHING",
    );
    await db.run(
      "INSERT INTO part_color_catalog (part_number, color_id, color_name) VALUES ('99163', 0, 'Black') ON CONFLICT DO NOTHING",
    );
    st.after(async () => {
      await db.run("DELETE FROM part_color_catalog WHERE part_number = '99163'").catch(() => {});
      await db.run("DELETE FROM part_catalog WHERE part_number = '99163'").catch(() => {});
    });
    await db.run(
      `INSERT INTO trash (user_id, type, number, color_id, label, rows) VALUES ($1, 'teil', '99164', 0, 'Plate 1 x 2 · Black', '{}')`,
      [uid],
    );
    const label = await _req('src/inventory/repository/trash.js').label(db, 'teil', uid, '99163', 0);
    assert.equal(label, 'Brick 2 x 4', 'the stored label of a new entry');
    const r = await hole('/trash');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const old = r.body.entries.find((/** @type {{ number: unknown }} */ e) => e.number === '99164');
    assert.deepEqual([old?.label, old?.color_name], ['Plate 1 x 2', 'Black']);
  });
});
