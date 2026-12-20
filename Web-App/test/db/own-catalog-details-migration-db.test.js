/**
 * Migration 0093: typed-in catalog values move from the shared
 * catalog to their account; verified values stay, inputs of deleted
 * accounts are dropped. Runs on legacy data in its own schema
 * (search_path), the real database stays untouched.
 *
 * Counter-checks (measured on 03.11.2026):
 *   A  the UPDATE on part_catalog left out → red: “the shared catalog
 *      only keeps verified data” (the column falls, the foreign name would remain)
 *   B  for teil_eigen all `*_von` values instead of only existing accounts → red:
 *      foreign key teil_eigen_user_id_fkey violated (account 2147480000)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const MIGRATION = fs.readFileSync(
  path.join(__dirname, '..', '..', 'db/migrations/0093-eigene-katalogangaben.sql'),
  'utf8',
);
const SCHEMA = `probe0093_${process.pid}`;

test('migration 0093: own catalog details', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;
  const c = await db.pool.connect();
  t.after(async () => {
    await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`).catch(() => {});
    await c.query(`DELETE FROM public.users WHERE username = $1`, [SCHEMA]).catch(() => {});
    c.release();
    await db.pool.end().catch(() => {});
  });
  await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await c.query(`CREATE SCHEMA ${SCHEMA}`);
  await c.query(`SET search_path TO ${SCHEMA}, public`);
  for (const tab of ['part_catalog', 'part_color_catalog', 'minifigs_catalog'])
    await c.query(`CREATE TABLE ${tab} (LIKE public.${tab} INCLUDING ALL)`);
  // Migration 0093 is history and still names the tables by their old
  // names (set_teile/set_figuren); 0124 (applied long ago) would otherwise have
  // renamed them right afterwards, as with a real order of the migrations.
  await c.query(`CREATE TABLE set_teile (LIKE public.set_parts INCLUDING ALL)`);
  await c.query(`CREATE TABLE set_figuren (LIKE public.set_minifigs INCLUDING ALL)`);
  await c.query(`ALTER TABLE part_catalog ADD COLUMN name_von integer, ADD COLUMN kategorie_von integer`);
  await c.query(
    `ALTER TABLE part_color_catalog ADD COLUMN farbname_von integer, ADD COLUMN farbcode_von integer, ADD COLUMN bild_von integer`,
  );
  await c.query(`ALTER TABLE minifigs_catalog ADD COLUMN name_von integer, ADD COLUMN bild_von integer`);
  await c.query(`CREATE VIEW set_parts_catalog AS SELECT 1 AS x`);
  await c.query(`CREATE VIEW set_minifigs_catalog AS SELECT 1 AS x`);

  const anna = (
    await c.query(`INSERT INTO public.users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [SCHEMA])
  ).rows[0].id;
  const route = 2147480000; // a deleted account
  await c.query(
    `INSERT INTO part_catalog (part_number, part_name, category_name, name_von, kategorie_von) VALUES
    ('p1', 'Annas Name', 'Brick', $1, NULL), ('p2', 'Geprüft', NULL, NULL, NULL), ('p3', 'Verwaist', NULL, $2, NULL)`,
    [anna, route],
  );
  await c.query(
    `INSERT INTO part_color_catalog (part_number, color_id, color_name, color_hex, image_url, farbname_von, farbcode_von, bild_von)
    VALUES ('p1', 4, 'Tresorrot', 'AB1234', 'https://cdn.rebrickable.com/a.jpg', $1, NULL, $1)`,
    [anna],
  );
  await c.query(
    `INSERT INTO minifigs_catalog (fig_number, fig_name, image_url, name_von) VALUES ('f1', 'Geheimfigur', NULL, $1)`,
    [anna],
  );
  // 0093 calls the trigger functions by their names of that time (0127 renamed them).
  for (const [previous, fresh] of [
    ['merke_teilekatalog_alt', 'remember_parts_catalog_old'],
    ['merke_teilekatalog_neu', 'remember_parts_catalog_new'],
    ['merke_teilekatalog_beide', 'remember_parts_catalog_both'],
  ]) {
    const def = (await c.query(`SELECT pg_get_functiondef('public.${fresh}()'::regprocedure) AS d`)).rows[0].d;
    // …and with the transition tables of that time (0251 renamed them to old_rows/new_rows).
    const then = def.replace(/\bold_rows\b/g, 'alt').replace(/\bnew_rows\b/g, 'neu');
    await c.query(then.replace(`public.${fresh}(`, `${SCHEMA}.${previous}(`));
  }
  await c.query(MIGRATION);

  await t.test('inputs are stored with the account', async () => {
    assert.deepEqual((await c.query('SELECT user_id, part_number, part_name, category_name FROM teil_eigen')).rows, [
      { user_id: anna, part_number: 'p1', part_name: 'Annas Name', category_name: null },
    ]);
    assert.deepEqual((await c.query('SELECT user_id, color_name, color_hex, image_url FROM teil_farbe_eigen')).rows, [
      { user_id: anna, color_name: 'Tresorrot', color_hex: null, image_url: 'https://cdn.rebrickable.com/a.jpg' },
    ]);
    assert.deepEqual((await c.query('SELECT user_id, fig_name FROM figur_eigen')).rows, [
      { user_id: anna, fig_name: 'Geheimfigur' },
    ]);
  });

  await t.test('the shared catalog only keeps verified data', async () => {
    assert.deepEqual(
      (await c.query('SELECT part_number, part_name, category_name FROM part_catalog ORDER BY 1')).rows,
      [
        { part_number: 'p1', part_name: null, category_name: 'Brick' },
        { part_number: 'p2', part_name: 'Geprüft', category_name: null },
        { part_number: 'p3', part_name: null, category_name: null },
      ],
    );
    assert.deepEqual((await c.query('SELECT color_name, color_hex, image_url FROM part_color_catalog')).rows, [
      { color_name: null, color_hex: 'AB1234', image_url: null },
    ]);
    assert.equal((await c.query('SELECT fig_name FROM minifigs_catalog')).rows[0].fig_name, null);
  });
});
