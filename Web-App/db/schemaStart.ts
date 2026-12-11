/** First start and migrations at startup: base into an empty database, open
 * migrations under a lock, checks for the runtime role. */
import fs from 'node:fs';
import path from 'node:path';
import type { Client, Pool } from 'pg';
import { runMigrations, openMigrations } from './migrate';
import { LOCKS } from '../src/infra/lockNamespaces';
import { logAndContinue } from '../src/infra/error';
import { log } from '../src/infra/log';

/** What happens after loading the base into an empty database (the first
 * account). The database layer knows no accounts; whoever creates the access passes it along. */
export type FirstStart = () => Promise<void>;

// The oldest migration an existing database may build on: db/base.sql
// and all migrations after it only know schemas from here on. Anything older first
// installs a version that still includes the earlier startup stages (UPGRADE.md).
// Moves once a year; files before it may then go (docs/ops/MIGRATIONS.md).
// biome-ignore lint/plugin/german-names: name of an applied migration file
export const MINIMUM_VERSION = '0050-teilezaehler-nur-bestehende-konten.sql';

/** An EMPTY database gets db/base.sql (an image of the migrations), then
 * only the newer migrations; an existing one stays untouched.
 * true if the base was loaded. */
export async function initSchema(ownConnection: () => Promise<Client>, firstStart?: FirstStart): Promise<boolean> {
  const c = await ownConnection();
  try {
    const fresh = !(await c.query("SELECT to_regclass('public.users') AS t")).rows[0].t;
    if (!fresh) return false;
    // A connection of its own, because the base sets session values (SET …) that
    // would otherwise stick to a pool connection.
    await c.query('BEGIN');
    await c.query(fs.readFileSync(path.join(__dirname, 'base.sql'), 'utf8'));
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch((r: Error) => log.warn('[schema] ROLLBACK failed:', r.message));
    throw e;
  } finally {
    await c.end().catch((r: Error) => log.warn('[schema] closing the connection:', r.message));
  }
  if (firstStart) await firstStart();
  else log.warn('⚠️  [schema] empty database without a first start: no first account created.');
  log.info('✅ PostgreSQL schema ready');
  return true;
}

// First start and migrations under an advisory lock (LOCKS.SCHEMA_INIT):
// if web and jobs start at once, exactly one migrates; the other waits.
// The runtime role (compose.yaml) may not change the schema: it only checks
// whether the migration service is done, instead of failing at CREATE.
/** `systemPool` writes the time zone when the runtime role only checks: it may only read global_settings (0117). */
export async function initSchemaOnce(
  pool: Pool,
  initSchema: () => Promise<boolean>,
  timeZone: string,
  systemPool: Pool = pool,
): Promise<void> {
  const client = await pool.connect();
  try {
    // Waiting for the other process is intended here, even longer than lock_timeout
    // and statement_timeout: a long migration there would abort the start (57014).
    await client.query('SET lock_timeout = 0');
    await client.query('SET statement_timeout = 0');
    await client.query(`SELECT pg_advisory_lock(${LOCKS.SCHEMA_INIT})`);
    await client.query('RESET statement_timeout');
    if (!(await maySchemaChangeOn(client))) return await checkOnlyStatus(client, timeZone, systemPool);
    const fresh = await initSchema();
    if (!fresh) await checkMinimumVersion(client);
    // Before open migrations a copy of the user data — not for a
    // freshly created, empty database.
    const applied = await runMigrations(client, { backup: !fresh });
    await writeEntryTimeZone(client, timeZone);
    if (applied.length) log.info(`✅ ${applied.length} migration(s) applied`);
    else if (!fresh) log.info('✅ schema up to date — no pending migrations');
  } finally {
    // Cleanup after the actual result: its error counts, not one from here.
    for (const sql of [
      `SELECT pg_advisory_unlock(${LOCKS.SCHEMA_INIT})`,
      'RESET lock_timeout',
      'RESET statement_timeout',
    ])
      await client.query(sql).catch(logAndContinue(`db:cleanup ${sql}`));
    client.release();
  }
}

/** The configured time zone for the trigger acquisition_day() (migration
 * 0078) — in the database, so every connection computes the same day. */
async function writeEntryTimeZone(client: import('pg').ClientBase, timeZone: string): Promise<void> {
  await client.query(
    `INSERT INTO global_settings (key, value) VALUES ('erfassung_zeitzone', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
     WHERE global_settings.value IS DISTINCT FROM EXCLUDED.value`,
    [timeZone],
  );
}

export const MAY_SCHEMA_CHANGE = `SELECT has_schema_privilege('public', 'CREATE') AS d`;
async function maySchemaChangeOn(client: import('pg').ClientBase): Promise<boolean> {
  return (await client.query<{ d: boolean }>(MAY_SCHEMA_CHANGE)).rows[0]?.d === true;
}

/** For the runtime role: an empty or unmigrated schema stops the start
 * instead of requests hitting missing columns. */
async function checkOnlyStatus(client: import('pg').ClientBase, timeZone: string, systemPool: Pool): Promise<void> {
  const fresh = !(await client.query("SELECT to_regclass('public.users') AS t")).rows[0].t;
  const open = fresh ? [] : await openMigrations(client);
  if (fresh || open.length)
    throw new Error(
      `${fresh ? 'The database is empty' : `Migrations pending: ${open.join(', ')}`}. This role may not change the schema; ` +
        'base schema and migrations are applied by the migration service as the migration role (UPGRADE.md#migrationsrolle).',
    );
  // db/base.sql carries no grants: until postgres/app-role.sh has run after it, the default
  // privileges let the runtime role read every password hash. Refuse to serve with those rights.
  const hashes = await client.query<{ open: boolean }>(
    "SELECT has_column_privilege('public.users', 'password_hash', 'SELECT') AS open",
  );
  if (hashes.rows[0]?.open)
    throw new Error(
      'The runtime role may read users.password_hash: the rights were not set up after the migrations. ' +
        'Run postgres/app-role.sh as superuser once more (service db-grants, UPGRADE.md#rechte-nach-migration).',
    );
  // Usually the migration service has already written the same value; otherwise the system role.
  const zone = await client.query("SELECT value FROM global_settings WHERE key = 'erfassung_zeitzone'");
  if (zone.rows[0]?.value !== timeZone) {
    const sys = await systemPool.connect();
    try {
      await writeEntryTimeZone(sys, timeZone);
    } finally {
      sys.release();
    }
  }
  log.info('✅ schema up to date (applied by the migration service)');
}

/** An existing database without a migration from MINIMUM_VERSION on stops the start
 * before a migration touches it: the newer ones assume tables that are
 * missing there and would otherwise write half a schema. */
async function checkMinimumVersion(client: import('pg').ClientBase): Promise<void> {
  const { rows } = await client.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present`);
  const newEnough =
    rows[0].present &&
    (await client.query('SELECT 1 FROM schema_migrations WHERE name >= $1 LIMIT 1', [MINIMUM_VERSION])).rows.length > 0;
  if (!newEnough)
    throw new Error(
      `the database is older than migration ${MINIMUM_VERSION}. First update to a version from before the ` +
        'removal of the earlier start stages, then to this one (UPGRADE.md#stichtag-0050).',
    );
}
