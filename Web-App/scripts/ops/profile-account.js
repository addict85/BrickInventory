#!/usr/bin/env node
/**
 * The throwaway account the nightly Baseline Profile signs in with (android-baseline-profile.yml):
 * name and password come from the run, the collection from the browser tests' sample stock, so
 * every main tab has rows to render. Needs a built dist/ and an empty database of its own.
 * PROFILE_PARTS and PROFILE_SETS (android-benchmark.yml) add that many manual parts and sets with images, the
 * large stock the benchmarks measure; the stock lives on this throwaway server, so no build of the app carries a fixture.
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const { DATABASE_URL, PROFILE_USER, PROFILE_PASSWORD, PROFILE_PARTS, PROFILE_SETS } = process.env;

if (!DATABASE_URL || !PROFILE_USER || !PROFILE_PASSWORD) {
  console.error('DATABASE_URL, PROFILE_USER and PROFILE_PASSWORD are required.');
  process.exit(1);
}

async function main() {
  const dbModule = require(path.join(ROOT, 'dist/db/database.js'));
  const db = dbModule.createDb(
    dbModule.dbConfigFromEnvironment(
      require(path.join(__dirname, '..', '..', 'dist', 'src', 'infra', 'config.js')).config(),
    ),
  );
  await db.initSchema();
  const c = await db.pool.connect();
  try {
    await require(path.join(ROOT, 'dist/db/migrate.js')).runMigrations(c);
  } finally {
    c.release();
  }
  const { hashPassword } = require(path.join(ROOT, 'dist/src/account/credentials/passwordHash.js'));
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
       VALUES ($1, $2, $3, true, true) RETURNING id`,
      [PROFILE_USER, `${PROFILE_USER}@example.org`, await hashPassword(PROFILE_PASSWORD)],
    )
  ).id;
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', 'en')`, [uid]);
  // The emulator must land on the tabs, not on the web setup wizard or a catalog download.
  await db.run(`INSERT INTO global_settings (key, value) VALUES ('einrichtung_erledigt', '1')
                ON CONFLICT (key) DO UPDATE SET value = '1'`);
  for (const k of ['rb_csv_last_sync', 'rb_part_categories_last_sync', 'rb_catalog_extras_last_sync'])
    await db.run(
      `INSERT INTO run_state (key, value) VALUES ($1, to_char(NOW(), 'YYYY-MM-DD'))
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k],
    );
  const { patternCollection, largeCollection } = require(path.join(ROOT, 'test/helpers/inventory.js'));
  await patternCollection(db, uid);
  const sets = Number(PROFILE_SETS || 0);
  if (sets > 0) {
    await largeCollection(db, uid, sets);
    await db.run('ANALYZE sets, set_acquisitions, rb_sets, set_catalog');
  }
  const parts = Number(PROFILE_PARTS || 0);
  if (parts > 0) {
    // One statement each: 20,000 single inserts would take minutes of the benchmark's budget.
    await db.run(
      `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
       SELECT $1, NULL, 'bench' || g, g % 40, 'manual' FROM generate_series(1, $2::int) g ON CONFLICT DO NOTHING`,
      [uid, parts],
    );
    await db.run(
      `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, condition, currency)
       SELECT $1, 'bench' || g, g % 40, 1 + g % 5, 'N', 'CHF' FROM generate_series(1, $2::int) g`,
      [uid, parts],
    );
    // Without statistics the first reads plan for empty tables until autovacuum comes by, up to a minute later.
    await db.run('ANALYZE parts, part_acquisitions');
  }
  const n = (await db.get('SELECT count(*)::int AS n FROM sets WHERE user_id = $1', [uid])).n;
  console.log(`Account ${PROFILE_USER}: ${n} sets, ${parts} seeded manual parts`);
  await db.pool.end();
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
