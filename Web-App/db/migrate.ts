/**
 * Schema migrations with numbered files.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ClientBase } from 'pg';
import { reportError, errorMessage, logAndContinue } from '../src/infra/error';
import type { DbInterface } from './types';
import { log } from '../src/infra/log';
import { FOLDED_MIGRATIONS } from './foldedMigrations';

/** How long a migration waits for a lock and how often it tries. */
interface LockPeriod {
  deadlineMs: number;
  attempts: number;
}

/** If another process holds a table (web process in the middle of a request,
 * open psql session), the migration service would hang silently without a deadline. With a deadline
 * it names the reason, tries again and gives up after the attempts. */
const LOCK_PERIOD: LockPeriod = { deadlineMs: 30_000, attempts: 3 };

async function withLockPeriod<T>(what: string, deadline: LockPeriod, work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (e) {
      if ((e as { code?: string }).code !== '55P03') throw e;
      const reason =
        `${what}: no lock after ${deadline.deadlineMs / 1000} s – another connection holds the ` +
        'table (pg_stat_activity shows which).';
      if (attempt >= deadline.attempts) throw new Error(`${reason} gave up after ${attempt} attempts.`);
      log.warn(`  ⏳ ${reason} attempt ${attempt + 1}/${deadline.attempts} …`);
    }
  }
}

/** All migrations not yet applied; `client` is a connection of its own, not the pool. */
async function runMigrations(
  client: ClientBase,
  {
    backup = false,
    lock = LOCK_PERIOD,
    dir = path.join(__dirname, 'migrations'),
  }: { backup?: boolean; lock?: LockPeriod; dir?: string } = {},
): Promise<string[]> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await renameChecksumColumn(client);
  await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT');

  if (!fs.existsSync(dir)) return [];

  // Sort lexicographically — hence the four-digit number in the file name. Gaps are intended: a
  // dropped or renumbered migration never passes its number on (MIGRATIONS.md, „Nummern“).
  const files = fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.sql'))
    .sort();
  if (!files.length) return [];

  const { rows }: { rows: Applied[] } = await client.query('SELECT name, checksum FROM schema_migrations');
  const done = new Set(rows.map(r => r.name));
  refuseNewerSchema([...done], files);
  await checkApplied(client, dir, rows);

  const open = files.filter(f => !done.has(f));
  if (open.length && backup) await secureUserData(client, open, lock);

  const applied: string[] = [];
  for (const file of open) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    if (WITHOUT_TRANSACTION.test(sql)) {
      await applyWithoutTransaction(client, file, sql, lock);
      applied.push(file);
      log.info(`  ✅ migration applied without transaction: ${file}`);
      continue;
    }
    if (/\bCONCURRENTLY\b/i.test(withoutComments(sql)))
      throw new Error(
        `Migration ${file} failed: CONCURRENTLY cannot run in a transaction; start the file with ` +
          `"-- migrate: without-transaction" (MIGRATIONS.md, „Indizes ohne Sperre“).`,
      );
    // One transaction per file: all or nothing.
    try {
      await withLockPeriod(`Migration ${file}`, lock, async () => {
        await client.query('BEGIN');
        try {
          // The pool's 30 s apply to requests, not to rebuilding a
          // large table; an abort in the middle would mean a restart loop.
          await client.query('SET LOCAL statement_timeout = 0');
          await client.query(`SET LOCAL lock_timeout = ${Math.trunc(lock.deadlineMs)}`);
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum(sql)]);
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(logAndContinue('migration:query'));
          throw e;
        }
      });
    } catch (e) {
      // Rethrow on purpose: startup aborts. A server that keeps running on a
      // half-migrated schema produces follow-up errors that
      // nobody traces back to this place anymore.
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
    applied.push(file);
    log.info(`  ✅ migration applied: ${file}`);
  }
  return applied;
}

interface Applied {
  name: string;
  checksum: string | null;
}

/** First line of a file whose statements cannot run in a transaction (CREATE INDEX CONCURRENTLY). */
const WITHOUT_TRANSACTION = /^-- migrate: without-transaction[ \t]*\r?\n/;
/** What such a file may hold: building an index without blocking writes is its only purpose, and each
 * statement repeats safely, because a crash between two of them leaves no row in schema_migrations. */
const CONCURRENT_STATEMENT =
  /^(?:CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS\s+("?)(\w+)\1\s+ON\s|DROP\s+INDEX\s+CONCURRENTLY\s+IF\s+EXISTS\s|REINDEX\s+(?:INDEX|TABLE)\s+CONCURRENTLY\s)/i;

const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, '');

/** The statements of a without-transaction file, or an error naming the first one it may not hold. */
function concurrentStatements(file: string, sql: string): string[] {
  const statements = withoutComments(sql)
    .split(/;\s*(?:\n|$)/)
    .map(st => st.trim())
    .filter(Boolean);
  const foreign = statements.find(st => !CONCURRENT_STATEMENT.test(st));
  if (foreign !== undefined || !statements.length)
    throw new Error(
      `Migration ${file}: a file without transaction holds only CREATE INDEX CONCURRENTLY IF NOT EXISTS, ` +
        `DROP INDEX CONCURRENTLY IF EXISTS or REINDEX … CONCURRENTLY; found: ${(foreign ?? '(nothing)').slice(0, 80)}`,
    );
  return statements;
}

/** Each statement on its own with the migration's deadlines. An aborted CREATE INDEX CONCURRENTLY leaves an
 * invalid index that IF NOT EXISTS would keep forever; it is dropped and built again. */
async function applyWithoutTransaction(client: ClientBase, file: string, sql: string, lock: LockPeriod) {
  const statements = concurrentStatements(file, sql);
  try {
    await client.query('SET statement_timeout = 0');
    await client.query(`SET lock_timeout = ${Math.trunc(lock.deadlineMs)}`);
    for (const statement of statements) {
      const m = CONCURRENT_STATEMENT.exec(statement);
      const index = m?.[2] && (m[1] ? m[2] : m[2].toLowerCase());
      await withLockPeriod(`Migration ${file}`, lock, async () => {
        if (index) {
          const { rows } = await client.query<{ name: string }>(
            `SELECT c.oid::regclass::text AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
              WHERE c.relname = $1 AND c.relnamespace = current_schema()::regnamespace AND NOT i.indisvalid`,
            [index],
          );
          for (const r of rows) await client.query(`DROP INDEX CONCURRENTLY IF EXISTS ${r.name}`);
        }
        await client.query(statement);
      });
    }
    await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum(sql)]);
  } catch (e) {
    throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
  } finally {
    await client.query('RESET statement_timeout; RESET lock_timeout').catch(logAndContinue('migration:reset'));
  }
}

/** Installations from before the English schema carry the column as `pruefsumme`. The runner reads the
 * column before any migration file runs, so the rename cannot be a migration file itself; it happens
 * here, once, and is a no-op afterwards. */
async function renameChecksumColumn(client: ClientBase): Promise<void> {
  await client.query(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
                   AND table_name = 'schema_migrations' AND column_name = 'pruefsumme')
         AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
                   AND table_name = 'schema_migrations' AND column_name = 'checksum') THEN
        ALTER TABLE schema_migrations RENAME COLUMN pruefsumme TO checksum;
      END IF;
    END $$`);
}

/** The database carries a migration this code does not know. */
export class SchemaNewerThanCode extends Error {
  override name = 'SchemaNewerThanCode';
}

/** An older image on a schema that newer migrations already changed would work on columns, checks and
 * policies it does not know. Unknown names below the last file are allowed: those are files cut off
 * before MINIMUM_VERSION, not newer ones. Only `.sql` names count, as for the files. */
export function refuseNewerSchema(applied: string[], files: string[]): void {
  const last = files.at(-1);
  if (last === undefined) return;
  const known = new Set(files);
  const newer = applied.filter(name => name.endsWith('.sql') && !known.has(name) && name > last).sort();
  if (newer.length)
    throw new SchemaNewerThanCode(
      `❌ [database] The database is newer than this version (migration ${newer.at(-1)}, this image ends at ` +
        `${last}) — start refused. Start an image that knows this migration again, or restore the backup ` +
        'taken before the update (UPGRADE.md#zurueck-auf-eine-aeltere-fassung).',
    );
}

/** SHA-256 of the content; line endings do not count (a Windows checkout is the same migration). */
function checksum(sql: string): string {
  return crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

/** An applied migration must not change, otherwise there would be two
 * schemas under one name. If the sum is missing (older row), it is
 * filled in once. */
async function checkApplied(client: ClientBase, dir: string, rows: Applied[]): Promise<void> {
  const changed: string[] = [];
  for (const r of rows) {
    const file = path.join(dir, r.name);
    if (!fs.existsSync(file)) {
      const folded = FOLDED_MIGRATIONS[r.name];
      if (folded !== undefined && r.checksum !== null && r.checksum !== folded) changed.push(r.name);
      continue;
    }
    const actual = checksum(fs.readFileSync(file, 'utf8'));
    if (r.checksum === null)
      await client.query('UPDATE schema_migrations SET checksum = $2 WHERE name = $1', [r.name, actual]);
    else if (r.checksum !== actual) changed.push(r.name);
  }
  if (changed.length)
    throw new Error(
      `migration(s) already applied were changed afterwards: ${changed.join(', ')}. ` +
        'Restore the old content and add the change as a new migration.',
    );
}

const BACKUPS_KEPT = 3;
/** Nobody needs a copy longer than this to undo a failed update;
 * after that it would only be a place where deleted accounts live on. */
const BACKUP_DEADLINE_DAYS = 30;
/** Copies are named `pre_migration_<UTC timestamp>`; those from before the English schema
 * `vor_migration_…`. Both prefixes have 14 characters, so the timestamp starts at the same place. */
const BACKUP_PREFIX = 'pre_migration_';
const BACKUP_SCHEMA = '^(pre|vor)_migration_[0-9]{17}$';
const ANY_BACKUP = '^(pre|vor)_migration_[0-9]+$';

type Querier = Pick<DbInterface, 'all' | 'run'>;
const viaClient = (c: ClientBase): Querier => ({
  all: async <T>(q: string, p?: unknown[]) => (await c.query(q, p)).rows as T[],
  run: async (q: string, p?: unknown[]) => ({ changes: (await c.query(q, p)).rowCount ?? 0 }),
});

/** Copies older than `days` (the date is in the schema name, UTC). The runtime role
 * does not own them and may not drop them; it empties them so no
 * deleted account lives on in them, and the next run of the migration
 * service removes the empty schema. @returns dropped or emptied schemas */
export async function cleanOldBackupsOn(c: Querier, days = BACKUP_DEADLINE_DAYS): Promise<number> {
  const rows = await c.all<{ nspname: string; own: boolean }>(
    `
    SELECT nspname, pg_has_role(nspowner, 'USAGE') AS own FROM pg_namespace WHERE nspname ~ '${BACKUP_SCHEMA}'
       AND to_timestamp(substr(nspname, 15, 14), 'YYYYMMDDHH24MISS') AT TIME ZONE 'UTC'
           < NOW() - make_interval(days => $1)`,
    [days],
  );
  let n = 0;
  for (const { nspname, own } of rows) {
    if (own) {
      await c.run(`DROP SCHEMA "${nspname}" CASCADE`);
      n++;
      continue;
    }
    let emptied = 0;
    for (const { relname } of await c.all<{ relname: string }>(
      `SELECT relname FROM pg_class WHERE relnamespace = $1::regnamespace AND relkind = 'r'`,
      [nspname],
    ))
      emptied += (await c.run(`DELETE FROM "${nspname}"."${relname.replace(/"/g, '""')}"`)).changes;
    if (emptied) n++;
  }
  return n;
}

/** Migration files missing from schema_migrations; without the table all of them. Refuses a database
 * that is newer than these files (refuseNewerSchema), so the runtime role checks that too. */
export async function openMigrations(client: ClientBase): Promise<string[]> {
  const dir = path.join(__dirname, 'migrations');
  const files = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter(f => f.endsWith('.sql'))
        .sort()
    : [];
  if (!(await client.query(`SELECT to_regclass('public.schema_migrations') AS t`)).rows[0].t) return files;
  const applied = (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map(
    row => row.name,
  );
  refuseNewerSchema(applied, files);
  const finished = new Set(applied);
  return files.filter(f => !finished.has(f));
}

/** A deleted account also from the copies, in the deleting transaction, so no copy
 * outlives the account. Through the owner's function (migration 0119): the web system role
 * may not read the copies itself. */
export async function removeAccountFromBackups(c: Querier, uid: number): Promise<number> {
  return (await c.all<{ n: number }>('SELECT delete_account_from_backups($1) AS n', [uid]))[0]?.n ?? 0;
}

/** Before open migrations, copy the user data (users, tables with user_id or
 * a foreign key to users) into a schema of its own: the container has
 * no pg_dump, and a transforming migration cannot be undone without a copy.
 * Three backups are kept; restoring is described in the README. */
async function secureUserData(client: ClientBase, open: string[], lock = LOCK_PERIOD): Promise<string> {
  const schema = `${BACKUP_PREFIX}${new Date().toISOString().replace(/\D/g, '').slice(0, 17)}`;
  const { rows } = await client.query<{ name: string }>(`
    SELECT DISTINCT c.table_name AS name
      FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
       AND (c.column_name = 'user_id' OR c.table_name = 'users')
    UNION
    SELECT r.relname FROM pg_constraint k
      JOIN pg_class r ON r.oid = k.conrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
     WHERE k.contype = 'f' AND k.confrelid = 'public.users'::regclass AND n.nspname = 'public'
     ORDER BY 1`);
  try {
    // The jobs service re-encrypts and empties copies as the jobs system role (postgres/app-role.sh); db-grants
    // gives it the policy too, this covers a start that migrates without that run.
    const jobsSystem = (
      await client.query<{ rolname: string }>(
        `SELECT rolname FROM pg_roles WHERE shobj_description(oid, 'pg_authid') = 'BrickInventory: Jobs-Systemrolle'`,
      )
    ).rows[0]?.rolname;
    await withLockPeriod('Backup before the migrations', lock, async () => {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL statement_timeout = 0');
        await client.query(`SET LOCAL lock_timeout = ${Math.trunc(lock.deadlineMs)}`);
        await client.query(`CREATE SCHEMA ${schema}`);
        for (const { name } of rows) {
          const t = client.escapeIdentifier(name);
          await client.query(`CREATE TABLE ${schema}.${t} AS TABLE public.${t}`);
          // The copy carries no policy of the original: without a policy the runtime role sees no row.
          await client.query(`ALTER TABLE ${schema}.${t} ENABLE ROW LEVEL SECURITY`);
          if (jobsSystem)
            await client.query(
              `CREATE POLICY system_jobs ON ${schema}.${t} TO ${client.escapeIdentifier(jobsSystem)} USING (true) WITH CHECK (true)`,
            );
        }
        await client.query(`COMMENT ON SCHEMA ${schema} IS ${client.escapeLiteral(`before ${open.join(', ')}`)}`);
        await client.query('COMMIT');
      } catch (e: unknown) {
        await client.query('ROLLBACK').catch((r: unknown) => reportError('migration:backup', r));
        throw e;
      }
    });
  } catch (e: unknown) {
    throw new Error(`Backup before the migrations failed: ${errorMessage(e)}`);
  }
  const previous = await client.query<{ nspname: string }>(`
    SELECT nspname FROM pg_namespace WHERE nspname ~ '${ANY_BACKUP}'
     ORDER BY substr(nspname, 15) DESC OFFSET ${BACKUPS_KEPT}`);
  for (const { nspname } of previous.rows)
    await client.query(`DROP SCHEMA ${client.escapeIdentifier(nspname)} CASCADE`);
  await cleanOldBackupsOn(viaClient(client));
  log.info(`  💾 ${rows.length} tables with user data saved to ${schema}`);
  return schema;
}

export { runMigrations, secureUserData };
