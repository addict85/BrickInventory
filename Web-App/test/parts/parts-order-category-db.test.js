/**
 * GET /parts?order=category sorts by the category's name as the category filter resolves it (an entered name,
 * else the catalog's via rb_parts), parts without a category last, and says that name in `category_label`;
 * on the live path and from the summary alike.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  partsOrder() not accepting 'category' (falls back to colour) → red: “db: by category” (no label, colour
 *      order)
 * Counter-checks (planned, verify in test phase):
 *   B  categoryLabel() without the rp_cat fallback → red: “db: by category” and “summary: by category” (the part
 *      with only a catalog category sorts last, label null)
 *   C  pageFromSummary() without the category joins → red: “summary: by category” (SQL error, falls back to the
 *      live path: source 'db')
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const { holdsSet, holdsPart } = require('../helpers/inventory');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

test('parts ordered by category on both paths', { concurrency: 1 }, async t => {
  const _req = require('../helpers/sources').buildAndRequire();
  const { dataOrSkip } = require('../helpers/db');
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const H = require('../helpers/sources').handlerModule(_req);
  const PS = _req('src/parts/summary.js');
  const P = process.pid;
  const NAME = `pcat-${P}`;
  const SN = `PC${P}-1`;
  const CAT_ID = 900000 + (P % 90000);
  // Entered name "Tiles"; catalog category "Bricks" via rb_parts; none.
  const [TILE, BRICK, NONE] = [`qt${P}`, `qb${P}`, `qn${P}`];
  await db.run('DELETE FROM users WHERE username=$1', [NAME]);
  const U = (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [NAME])).id;
  await db.run(`INSERT INTO rb_part_categories (id, name) VALUES ($1, 'Bricks') ON CONFLICT (id) DO NOTHING`, [CAT_ID]);
  await db.run(`INSERT INTO rb_parts (part_num, name, part_cat_id) VALUES ($1, 'Brick', $2) ON CONFLICT DO NOTHING`, [
    BRICK,
    CAT_ID,
  ]);
  await db.run(
    `INSERT INTO part_catalog (part_number, part_name, category_name)
     VALUES ($1, 'A tile', 'Tiles'), ($2, 'B brick', NULL), ($3, 'C none', NULL) ON CONFLICT (part_number) DO NOTHING`,
    [TILE, BRICK, NONE],
  );
  await holdsSet(db, U, SN, 1);
  for (const nr of [TILE, BRICK, NONE]) await holdsPart(db, U, nr, { setNumber: SN, colorId: 4, quantity: 1 });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id=$1', [U]);
    await db.run('DELETE FROM set_parts WHERE set_number=$1', [SN]);
    await db.run('DELETE FROM part_catalog WHERE part_number = ANY($1)', [[TILE, BRICK, NONE]]);
    await db.run('DELETE FROM rb_parts WHERE part_num=$1', [BRICK]);
    await db.run('DELETE FROM rb_part_categories WHERE id=$1', [CAT_ID]);
    await db.pool.end().catch(() => {});
  });

  /** @param {string} route @param {Record<string, string>} query */
  const check = async (route, query) => {
    const r = await H.partsQuery(U, { ...query, order: 'category', page_size: 50 });
    assert.equal(r.source, route);
    assert.deepEqual(
      r.parts.map((/** @type {{ part_number: string, category_label: unknown }} */ p) => [
        p.part_number,
        p.category_label,
      ]),
      [
        [BRICK, 'Bricks'],
        [TILE, 'Tiles'],
        [NONE, null],
      ],
      `${route}: by category`,
    );
  };
  await t.test('db: by category', () => check('db', {}));
  await t.test('summary: by category', async () => {
    await PS.rebuildNow(U);
    await check('summary', { exclude_manual: '1' });
  });
});
