/**
 * The few parts a person recorded one by one are found without reading the set parts beside them, also when one
 * household holds nearly the whole table: there no index on the account helps (migration 0345).
 *
 * Counter-check (2.1.2027):
 *   A  the index of migration 0345 over no rows → red: “the statistics find the manual parts without reading
 *      the set parts”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');

/** @param {any} node @returns {string[]} the tables the plan reads from end to end */
const readWhole = node => [
  ...(node['Node Type'] === 'Seq Scan' ? [node['Relation Name']] : []),
  ...(node.Plans ?? []).flatMap(readWhole),
];

test('the statistics find the manual parts without reading the set parts', { timeout: 120_000 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const { id } = await db.get(
    `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
    [`mpp${P}`],
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [id]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, num_parts, source)
     SELECT 'mpp${P}x' || g || '-1', 'Plan ' || g, 2000, 100, 'api' FROM generate_series(1, 300) g`,
  );
  await db.run(
    `INSERT INTO sets (user_id, set_number) SELECT $1, set_num FROM rb_sets WHERE set_num LIKE 'mpp${P}x%'`,
    [id],
  );
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
     SELECT user_id, set_number, 'mpp' || k, k % 30, 'set' FROM sets, generate_series(1, 100) k WHERE user_id = $1`,
    [id],
  );
  await db.run(
    `INSERT INTO parts (user_id, part_number, color_id, source)
     SELECT $1, 'mpm' || k, k % 5, 'manual' FROM generate_series(1, 20) k`,
    [id],
  );
  // One of the manual parts is in a set as well, and one part only there: each counts once.
  await db.run(
    `INSERT INTO parts_summary (user_id, part_key, color_id, part_number, total_quantity)
     VALUES ($1, 'mpm1', 1, 'mpm1', 4), ($1, 'mpp9', 9, 'mpp9', 3)`,
    [id],
  );
  await db.exec('ANALYZE parts');

  /** @type {[string, unknown[]][]} */
  const sent = [];
  const recorder = new Proxy(db, {
    get: (target, name) =>
      name === 'get'
        ? (/** @type {string} */ sql, /** @type {unknown[]} */ params) => {
            sent.push([sql, params]);
            return target.get(sql, params);
          }
        : Reflect.get(target, name),
  });
  const stats = await _req('src/parts/repository/partsFacets.js').stats(recorder, [id], true);
  assert.deepEqual([stats.unique_parts, stats.unique_colors, stats.total_parts], [21, 6, 7]);
  assert.equal(sent.length, 2);
  for (const [sql, params] of sent) {
    /** @type {any} */
    const plan = (await db.all(`EXPLAIN (FORMAT JSON) ${sql}`, params))[0]['QUERY PLAN'][0].Plan;
    assert.ok(!readWhole(plan).includes('parts'), `reads every part: ${sql.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
});
