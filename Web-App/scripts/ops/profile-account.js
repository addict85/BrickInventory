#!/usr/bin/env node
/**
 * The throwaway account the nightly Baseline Profile signs in with (android-baseline-profile.yml):
 * name and password come from the run, the collection from the browser tests' sample stock, so
 * every main tab has rows to render. Needs a built dist/ and an empty database of its own.
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const { DATABASE_URL, PROFILE_USER, PROFILE_PASSWORD } = process.env;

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
  await require(path.join(ROOT, 'test/helpers/inventory.js')).patternCollection(db, uid);
  const n = (await db.get('SELECT count(*)::int AS n FROM sets WHERE user_id = $1', [uid])).n;
  console.log(`Account ${PROFILE_USER}: ${n} sets`);
  await db.pool.end();
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
