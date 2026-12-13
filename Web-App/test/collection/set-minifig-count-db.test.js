/**
 * The set detail's minifigure count: Brickset's number when there is one, else the set's figure
 * list from an import. Without Brickset the detail said "—" next to the figures the Minifiguren
 * tab lists for the same set (UX review 3).
 *
 * Counter-check (measured 01.12.2026): SET.minifigs back to plain `c.minifigs` → red: “without
 * Brickset the figure list counts” (null instead of 3).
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

test('minifigure count in the set detail', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const USER = `figcount-${process.pid}`;
  const SN = `7519${process.pid}-1`;
  await db.run('DELETE FROM users WHERE username = $1', [USER]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [USER])).id;
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, num_parts, source) VALUES ($1, 'Falke', 2017, 30, 'api')
                ON CONFLICT (set_num) DO NOTHING`,
    [SN],
  );
  await db.run(`INSERT INTO set_catalog (set_number) VALUES ($1) ON CONFLICT (set_number) DO NOTHING`, [SN]);
  await db.run(
    `INSERT INTO set_minifigs (set_number, fig_number, quantity) VALUES ($1, 'fig-a', 1), ($1, 'fig-b', 2)`,
    [SN],
  );
  await holdsSet(db, uid, SN, 1);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run('DELETE FROM set_minifigs WHERE set_number = $1', [SN]).catch(() => {});
    await db.run('DELETE FROM set_catalog WHERE set_number = $1', [SN]).catch(() => {});
    await db.run('DELETE FROM rb_sets WHERE set_num = $1', [SN]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const detail = async () => (await (await fetch(`${base}/api/v2/sets/${SN}`)).json()).set;

  await t.test('without Brickset the figure list counts', async () => {
    assert.equal((await detail()).minifigs, 3);
  });

  await t.test("Brickset's number comes first", async () => {
    await db.run('UPDATE set_catalog SET minifigs = 5 WHERE set_number = $1', [SN]);
    assert.equal((await detail()).minifigs, 5);
  });
});
