/**
 * startup/databaseRoles.ts with postgres/app-role.sql: the migration role owns everything, the runtime role
 * of app and jobs only reads and writes rows; both without superuser rights.
 * Checked on an existing installation (objects belong to the superuser or
 * still to the runtime role with too many rights) and on a new one; migration
 * happens as the migration role, the runtime role only checks the state.
 *
 * Counter-checks (measured on 02.11.2026):
 *   A  the loop over pg_class removed in the script → red: “existing
 *      installation” (tables still belong to the superuser, ALTER TABLE as
 *      app fails)
 *   B  NOSUPERUSER replaced by SUPERUSER → red: “existing installation”
 *      and “new installation” (rolsuper)
 *   C  the REVOKE loop removed → red: “existing installation”
 *      (pg_execute_server_program stays, COPY … PROGRAM works)
 *   D  the comparison with the superuser password removed → red: “an equal
 *      password is rejected”
 *   E  in warnAboutSuperuser() rolsuper no longer respected → red:
 *      “existing installation” (the start also warns as app role)
 *   O  (04.11.2026) in warnAboutSuperuser() the start ban without
 *      DB_ALLOW_SUPERUSER deleted → red: “existing installation”
 *      (production starts as superuser)
 *   O2 (17.12.2026) warnAboutSuperuser() reading dbAllowRowSecurityBypass instead of
 *      dbAllowSuperuser → red: “the other two switches let a superuser start”;
 *      the legacy default `allowAll` dropped from DB_ALLOW_SUPERUSER in config.ts →
 *      red: “the former switch no longer opens the superuser start”;
 *      warnAboutRowSecurityBypass() reading dbAllowSuperuser → red: “allowing a
 *      superuser also lets the owner start as runtime role”
 *   F  PGOPTIONS and `SET search_path` removed → red: “the migration role
 *      slips nothing under the superuser” (an operator of the role creates a
 *      superuser role)
 *   G  `ALTER DATABASE … RESET ALL` removed → red: the same check
 *      (the database's search_path stays for later superuser sessions)
 *   H  `-c role=none` and `SET ROLE NONE` removed → red: the same check
 *      (“slipped-in SET role”: the session runs as the migration role)
 *   I  `password_hash` deleted from the read role's block list → red:
 *      “the read role sees no secrets”
 *   J  (03.11.2026) `REVOKE TEMPORARY … FROM PUBLIC` deleted → red:
 *      “the read role creates temporary tables”
 *   K  (03.11.2026) `api_tokens_consumed` deleted from the block list →
 *      red: “SELECT token FROM api_tokens_consumed”
 *   L  (03.11.2026, allowlist) `password_hash` added to the line `users:` of
 *      READ_COLUMNS → red: “the read role sees no secrets”
 *      (SELECT password_hash succeeds) and “… reads exactly the allowlist”
 *   M  the allowlist loop replaced by the old block list (all columns
 *      except the known secrets) → red: “new columns and tables
 *      stay unreadable” (users.new_secret readable)
 *   N  in src/infra/databaseRoles.ts DB_APP_PASSWORD left out of the names for secretsFromFiles → red:
 *      “passwords from files” (DB_APP_PASSWORD missing)
 *   P  (06.11.2026) the loop over vor_migration_* removed → red:
 *      “existing installation” (permission denied for schema vor_migration_…)
 *   Separate migration role (11.11.2026, each alone; F–H repeated the same day
 *   against the migration role, which can now create functions):
 *   Q  the default privileges for tables deleted → red: “new installation”
 *      (permission denied for table schema_migrations) and “what the
 *      migration role creates later …” (permission denied for table spaeter)
 *   R  `GRANT CONNECT, TEMPORARY` → only CONNECT → red: “… may not DROP …”,
 *      “the catalog import swaps as jobs role” (temporary tables)
 *   S  csvSwap.ts again `CREATE UNLOGGED TABLE` → red: “the catalog import
 *      swaps as runtime role” (permission denied for schema public)
 *   T  the database handed back to the runtime role → red: “existing
 *      installation”, “new installation”, “… may not DROP …”
 *   U  in initSchemaOnce the branch for roles without CREATE deleted → red:
 *      “new installation” (no message “Die Datenbank ist leer …”)
 *   V  in startup/migrate.ts the check changeMaySchema() deleted →
 *      red: “… open migrations” (the service reports success as runtime role)
 *   W  in scripts/ops/separate-roles.sh `docker compose run --rm db-roles`
 *      deleted → red: “scripts/ops/separate-roles.sh converts …”
 *   X  TRUNCATE added for the runtime role → red: “… may not DROP …”
 *      (Missing expected rejection: TRUNCATE wanted)
 *   Y  in cleanUpOldBackups the emptying for foreign copies deleted →
 *      red: “what the migration role creates later …” (0 instead of 1 emptied)
 *   Z  (13.11.2026) the read role again NOBYPASSRLS → red: “row security
 *      applies to the runtime role …” (pgweb sees 0 rows); likewise with
 *      `ALTER TABLE sets DISABLE ROW LEVEL SECURITY` before the check (the
 *      runtime role sees 1 row without an account)
 *   System role (13.11.2026, each alone):
 *   AA the system role NOBYPASSRLS → red: “existing installation”
 *      (rolbypassrls) and “row security applies …” (system role sees 0)
 *   AB the same with DB_SYSTEM_PASSWORD → red: “passwords from
 *      files” and “scripts/ops/separate-roles.sh …” (DB_SYSTEM_PASSWORD missing)
 *   AC privileges granted only to the runtime role → red: “runtime
 *      and system role may …” and “row security applies …” (permission denied)
 *
 *   Account tables (14.11.2026, each alone):
 *   AE in app-role.sh the block for users/user_sessions deleted → red: “… and
 *      after every run of app-role.sh …” (GRANT ON ALL TABLES gives both back)
 *   AF the policy `lesen` on account_links for all commands (without `FOR SELECT`) →
 *      red: both (the INSERT into the foreign household succeeds)
 *   AG in app-role.sh the loop over vor_migration_* for RLS deleted → red:
 *      “… copies before migrations …” (the runtime role reads the copy's hash)
 *
 *   Only the system role writes credentials (migration 0117, measured 14.11.2026, each alone):
 *   AI in app-role.sh the REVOKE on users deleted → red: “… and after every run …”
 *      (GRANT ON ALL TABLES gives INSERT/UPDATE/DELETE back)
 *   AJ admin_log_cleanup() as SECURITY INVOKER → red: both (the system role
 *      may not delete itself, the cleanup fails)
 *   AM (26.12.2026) in app-role.sql the REVOKE on schema_migrations deleted → red: “… and after every run …”
 *   AK in app-role.sh the REVOKE on admin_log only for the runtime role → red:
 *      “… and after every run …” (the system role deletes log lines)
 *
 *   Runtime role may not itself bypass row security (23.11.2026, measured):
 *   AL warnAboutRowSecurityBypass() deleted from startup/database.ts → red:
 *      “the runtime role itself may not bypass row security …” (TypeError:
 *      warnAboutRowSecurityBypass is not a function)
 *
 *   db/base.sql without grants (06.12.2026; AD and AH, the loops of 0115/0117, no longer run on a new
 *   installation since the image holds them):
 *   AM in checkOnlyStatus() the check on users.password_hash deleted → red: “new installation”
 *      (the runtime role starts before app-role.sh ran after the migration)
 *
 * Prerequisite: TEST_DATABASE_URL with superuser (creates databases and a
 * role) and psql from version 15 (\getenv).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { noDb, missingPrecondition } = require('../helpers/db');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const RUNNER = path.join(ROOT, 'dist', 'startup', 'databaseRoles.js');
const BASIS = new URL(
  process.env.TEST_DB_BASIS || process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest',
);
const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
require('../helpers/sources').buildAndRequire();

const { testName, cleanRemainder } = require('../helpers/test-names');
const prefix = testName('rolle');
const ROLE = `${prefix}_app`.toLowerCase();
const MIG = `${prefix}_mig`.toLowerCase();
const READ = `${prefix}_lesen`.toLowerCase();
const EVIL = `${prefix}_boese`.toLowerCase();
const SYS = `${prefix}_sys`.toLowerCase();
const SYSWEB = `${prefix}_sysweb`.toLowerCase();
const SYSJOBS = `${prefix}_sysjobs`.toLowerCase();
const JOBS = `${prefix}_jobs`.toLowerCase();
const JOBS_PW = `jobs-${process.pid}-geheim`;
const SYS_PW = `sys-${process.pid}-geheim`;
const READ_PW = `lesen-${process.pid}-geheim`;
const PASSWORD = `app-${process.pid}-geheim`;
const MIG_PW = `mig-${process.pid}-geheim`;
/** @param {string} s */
const id = s => `"${s.replace(/"/g, '""')}"`;
/** @param {string} db @param {string | null} [user] @param {string | null} [pw] */
const url = (db, user, pw) => {
  const u = new URL(BASIS);
  u.pathname = '/' + db;
  if (user) {
    u.username = user;
    u.password = /** @type {string} */ (pw);
  }
  return u.toString();
};

/** @param {string} db */
function setUpRole(db, more = {}) {
  return spawnSync(process.execPath, [RUNNER], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PGHOST: BASIS.hostname,
      PGPORT: BASIS.port || '5432',
      PGUSER: decodeURIComponent(BASIS.username),
      PGPASSWORD: decodeURIComponent(BASIS.password),
      PGDATABASE: db,
      DB_APP_USER: ROLE,
      DB_APP_PASSWORD: PASSWORD,
      DB_MIGRATION_USER: MIG,
      DB_MIGRATION_PASSWORD: MIG_PW,
      DB_LESEN_USER: READ,
      PGWEB_DB_PASSWORD: READ_PW,
      DB_SYSTEM_USER: SYS,
      DB_SYSTEM_WEB_USER: SYSWEB,
      DB_SYSTEM_JOBS_USER: SYSJOBS,
      DB_SYSTEM_PASSWORD: SYS_PW,
      DB_JOBS_USER: JOBS,
      DB_JOBS_PASSWORD: JOBS_PW,
      ...more,
    },
  });
}

/** Schema and migrations in their own process, as at startup.
 * @param {string} dbUrl
 */
function schemaAsAccount(dbUrl, call = 'initSchemaOnce') {
  return spawnSync(
    process.execPath,
    [
      '-e',
      `const m = require('./dist/db/database.js'); const db = m.createDb(m.dbConfigFromEnvironment(require('./dist/src/infra/config.js').config())); db.${call}().then(() => db.pool.end()).catch(e => { console.error(e.message); process.exit(1); })`,
    ],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: dbUrl } },
  );
}

/** @param {import('../helpers/db').TestClient} c */
async function foreignOwned(c) {
  return (
    await c.query(
      `
    SELECT 'relation ' || oid::regclass AS was FROM pg_class c
     WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','v','m','S') AND relowner <> $1::regrole
       AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 'funktion ' || oid::regprocedure FROM pg_proc p
     WHERE pronamespace = 'public'::regnamespace AND proowner <> $1::regrole
       AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`,
      [MIG],
    )
  ).rows.map((/** @type {{ was: unknown }} */ row) => row.was);
}

/** @param {import('../helpers/db').TestClient} c */
async function roleRights(c, role = ROLE) {
  const row = (
    await c.query(
      `SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls,
      (SELECT count(*)::int FROM pg_auth_members WHERE member = r.oid) AS member
      FROM pg_roles r WHERE rolname = $1`,
      [role],
    )
  ).rows[0];
  return row;
}

/** A connection as `user`, for one block.
 * @param {string} db
 * @param {string | null} user
 * @param {string | null} pw
 * @template T @param {(c: import('pg').Client) => Promise<T>} fn @returns {Promise<T>}
 */
async function as(db, user, pw, fn) {
  const c = new Client({ connectionString: url(db, user, pw) });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

test('database role of the app', { concurrency: 1, timeout: 180_000 }, async t => {
  const admin = new Client({ connectionString: BASIS.toString() });
  try {
    await admin.connect();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const su = (await admin.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user')).rows[0]?.rolsuper;
  const psql = spawnSync('psql', ['--version'], { encoding: 'utf8' });
  const variant = Number(psql.stdout?.match(/(\d+)\./)?.[1] ?? 0);
  if (!su || variant < 15) {
    await admin.end();
    missingPrecondition(t, 'kein Superuser oder psql unter 15');
    return;
  }
  await cleanRemainder(admin, 'rolle');
  const previous = `${prefix}_alt`,
    fresh = `${prefix}_neu`,
    migration = `${prefix}_umstieg`;
  t.after(async () => {
    for (const db of [previous, fresh, migration])
      await admin.query(`DROP DATABASE IF EXISTS ${id(db)} WITH (FORCE)`).catch(() => {});
    for (const r of [JOBS, ROLE, MIG, READ, EVIL, SYS])
      await admin.query(`DROP ROLE IF EXISTS ${id(r)}`).catch(() => {});
    await admin.end();
  });

  await t.test('existing installation', async () => {
    await admin.query(`CREATE DATABASE ${id(previous)}`);
    const s = schemaAsAccount(url(previous));
    assert.equal(s.status, 0, s.stderr);
    // NOLOGIN: app-role.sh switches on the login itself; a leftover after
    // an abort is thus not a superuser one can log in as.
    await admin.query(`CREATE ROLE ${id(ROLE)} NOLOGIN SUPERUSER CREATEROLE`);
    await admin.query(`GRANT pg_execute_server_program TO ${id(ROLE)}`);
    // State up to round 17: database and tables belonged to the runtime role.
    await admin.query(`ALTER DATABASE ${id(previous)} OWNER TO ${id(ROLE)}`);
    await as(previous, null, null, c =>
      c.query(`ALTER TABLE users OWNER TO ${id(ROLE)}; ALTER TABLE sets OWNER TO ${id(ROLE)}`),
    );
    // A copy before migrations that the superuser still created.
    const copy = new Client({ connectionString: url(previous) });
    await copy.connect();
    try {
      await copy.query('CREATE SCHEMA vor_migration_20261029195422666');
      await copy.query('CREATE TABLE vor_migration_20261029195422666.users AS TABLE public.users');
    } finally {
      await copy.end();
    }

    const r = setUpRole(previous);
    assert.equal(r.status, 0, r.stderr);
    const withoutRights = {
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: false,
      member: 0,
    };
    assert.deepEqual(await roleRights(admin), withoutRights);
    assert.deepEqual(await roleRights(admin, MIG), withoutRights);
    assert.deepEqual(await roleRights(admin, SYS), { ...withoutRights, rolbypassrls: true });
    const c = new Client({ connectionString: url(previous) });
    await c.connect();
    try {
      assert.deepEqual(await foreignOwned(c), []);
      assert.ok(
        (
          await c.query(
            "SELECT count(*)::int AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'",
          )
        ).rows[0].n > 50,
      );
      assert.equal(
        (await c.query('SELECT pg_get_userbyid(datdba) AS e FROM pg_database WHERE datname = current_database()'))
          .rows[0].e,
        MIG,
      );
      assert.equal(
        (
          await c.query(
            `SELECT pg_get_userbyid(nspowner) AS e FROM pg_namespace WHERE nspname = 'vor_migration_20261029195422666'`,
          )
        ).rows[0].e,
        MIG,
      );
    } finally {
      await c.end();
    }

    await as(previous, MIG, MIG_PW, async mig => {
      await mig.query('ALTER TABLE users ADD COLUMN rollenprobe int');
      await mig.query('ALTER TABLE users DROP COLUMN rollenprobe');
      await assert.rejects(mig.query("COPY (SELECT 1) TO PROGRAM 'true'"), /permission denied|must be superuser/);
    });
    await as(previous, ROLE, PASSWORD, async app => {
      await assert.rejects(
        app.query('ALTER TABLE users ADD COLUMN rollenprobe int'),
        /must be owner/,
        'the former owner still changes tables',
      );
      await assert.rejects(app.query("COPY (SELECT 1) TO PROGRAM 'true'"), /permission denied|must be superuser/);
      // Deleted accounts also disappear from the copies; only the migration role may remove them.
      await app.query('DELETE FROM vor_migration_20261029195422666.users WHERE id = -1');
      await assert.rejects(app.query('DROP SCHEMA vor_migration_20261029195422666 CASCADE'), /must be owner/);
    });
    await as(previous, MIG, MIG_PW, mig => mig.query('DROP SCHEMA vor_migration_20261029195422666 CASCADE'));
    const m = schemaAsAccount(url(previous, MIG, MIG_PW), 'initSchema');
    assert.equal(m.status, 0, `Schema and migrations as the migration role: ${m.stderr}`);
    assert.equal(setUpRole(previous).status, 0, 'a second run fails');

    /** @param {string} dbUrl */
    const warning = (dbUrl, env = {}) =>
      spawnSync(
        process.execPath,
        [
          '-e',
          "const m = require('./dist/db/database.js'); const db = m.createDb(m.dbConfigFromEnvironment(require('./dist/src/infra/config.js').config())); require('./dist/startup/database.js').warnAboutSuperuser(db).then(w => { console.log('WARNUNG=' + w); return db.pool.end(); })",
        ],
        { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: dbUrl, ...env } },
      );
    const ban = warning(url(previous));
    assert.equal(ban.status, 1, `production starts as superuser: ${ban.stdout}`);
    assert.match(ban.stderr, /superuser — start refused.*DB_ALLOW_SUPERUSER=1/);
    assert.match(
      warning(url(previous), { DB_ALLOW_SUPERUSER: '1' }).stdout,
      /WARNUNG=true/,
      'with the escape hatch the startup does not warn',
    );
    assert.equal(
      warning(url(previous), { DB_ALLOW_ROW_SECURITY_BYPASS: '1', DB_ALLOW_WEB_ACCOUNT_ASSERT: '1' }).status,
      1,
      'the other two switches let a superuser start',
    );
    assert.match(
      warning(url(previous), { DB_SUPERUSER_ALLOWED: '1' }).stdout,
      /WARNUNG=true/,
      'the former switch no longer opens the superuser start',
    );
    assert.match(warning(url(previous, ROLE, PASSWORD)).stdout, /WARNUNG=false/);
    assert.match(warning(url(previous, MIG, MIG_PW)).stdout, /WARNUNG=false/);
  });

  await t.test('new installation', async () => {
    await admin.query(`CREATE DATABASE ${id(fresh)}`);
    const r = setUpRole(fresh);
    assert.equal(r.status, 0, r.stderr);
    const prior = schemaAsAccount(url(fresh, ROLE, PASSWORD));
    assert.notEqual(prior.status, 0, 'the runtime role starts on an empty database');
    assert.match(prior.stderr, /The database is empty\. This role may not change the schema/);
    const s = schemaAsAccount(url(fresh, MIG, MIG_PW));
    assert.equal(s.status, 0, `the first schema as the migration role: ${s.stderr}`);
    // db/base.sql carries no grants: until app-role.sh ran again (db-grants), the runtime role
    // would read every password hash, and it refuses to start.
    const early = schemaAsAccount(url(fresh, ROLE, PASSWORD));
    assert.notEqual(early.status, 0, 'the runtime role starts before the rights are set up');
    assert.match(early.stderr, /may read users\.password_hash.*app-role\.sh/s);
    const again = setUpRole(fresh);
    assert.equal(again.status, 0, again.stderr);
    const app = schemaAsAccount(url(fresh, ROLE, PASSWORD));
    assert.equal(app.status, 0, `the runtime role starts on the migrated schema: ${app.stderr}`);
    const c = new Client({ connectionString: url(fresh) });
    await c.connect();
    try {
      assert.deepEqual(await foreignOwned(c), []);
      assert.ok((await c.query("SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'")).rowCount, 'pg_trgm is missing');
    } finally {
      await c.end();
    }
    assert.equal((await roleRights(admin)).rolsuper, false);
  });

  /** Exactly these write privileges (0117): credentials, global settings and the log.
   * @param {string} db
   * @param {number} account
   */
  const checkAccessRights = async (db, account) => {
    /** @param {string} role @param {string} obj @param {string} type @param {boolean} [func] */
    const question = (role, obj, type, func) =>
      as(db, null, null, c =>
        c
          .query(
            func ? 'SELECT has_function_privilege($1, $2, $3) AS yes' : 'SELECT has_table_privilege($1, $2, $3) AS yes',
            [role, obj, type],
          )
          .then(r => r.rows[0].yes),
      );
    /** @type {Record<string, boolean>} */
    const actual = {};
    for (const [role, short] of [
      [ROLE, 'app'],
      [SYS, 'sys'],
    ]) {
      for (const table of ['users', 'global_settings', 'admin_log', 'app_logs', 'schema_migrations'])
        for (const type of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'])
          actual[`${short} ${table} ${type}`] = await question(role, `public.${table}`, type);
      actual[`${short} aufraeumen EXECUTE`] = await question(role, 'public.admin_log_cleanup()', 'EXECUTE', true);
      actual[`${short} log cleanup EXECUTE`] = await question(role, 'public.app_logs_cleanup()', 'EXECUTE', true);
    }
    /** @type {Record<string, boolean>} */
    const want = {};
    for (const k of Object.keys(actual)) want[k] = false;
    // Table-wide (has_table_privilege only checks whole tables here; the runtime role has SELECT on users
    // column-wise without password_hash, see above).
    for (const k of ['app global_settings SELECT', 'app admin_log SELECT', 'app admin_log INSERT']) want[k] = true;
    for (const t of ['users', 'global_settings'])
      for (const a of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) want[`sys ${t} ${a}`] = true;
    for (const k of ['sys admin_log SELECT', 'sys admin_log INSERT', 'sys aufraeumen EXECUTE']) want[k] = true;
    // Injected SQL may neither make an update skip a migration nor erase its traces (migration 0293).
    for (const short of ['app', 'sys'])
      for (const k of ['app_logs SELECT', 'app_logs INSERT', 'schema_migrations SELECT']) want[`${short} ${k}`] = true;
    want['sys log cleanup EXECUTE'] = true;
    assert.deepEqual(actual, want);
    const columns = (
      await as(db, null, null, c =>
        c.query(
          `SELECT a.attname FROM pg_attribute a WHERE a.attrelid = 'public.users'::regclass AND a.attnum > 0
              AND NOT a.attisdropped AND has_column_privilege($1, 'public.users', a.attname, 'UPDATE') ORDER BY 1`,
          [ROLE],
        ),
      )
    ).rows.map((/** @type {{ attname: unknown }} */ row) => row.attname);
    assert.deepEqual(columns, ['first_name', 'last_name'], 'in users the runtime role only writes the names');

    // And the way an injected query tried it. The jobs role has exactly the runtime role's rights
    // (membership) and may name the account (assert_account, 0150), which the runtime role may not.
    await as(db, JOBS, JOBS_PW, async app => {
      for (const sql of [
        'UPDATE users SET is_admin = true WHERE id = $1',
        "UPDATE users SET password_hash = 'x' WHERE id = $1",
        "UPDATE users SET email = 'boese@example.org' WHERE id = $1",
        'UPDATE users SET session_version = 0 WHERE id = $1',
        'DELETE FROM users WHERE id = $1',
        'DELETE FROM admin_log WHERE target_id = $1',
        "UPDATE admin_log SET action = 'x' WHERE target_id = $1",
        "INSERT INTO global_settings (key, value) VALUES ('registration_enabled', $1::text)",
        'SELECT admin_log_cleanup() WHERE $1::int > 0',
        'DELETE FROM app_logs WHERE id = $1',
        "INSERT INTO schema_migrations (name) VALUES ('9999-' || $1::text)",
        'DELETE FROM schema_migrations WHERE length(name) > $1',
      ])
        await assert.rejects(app.query(sql, [account]), /permission denied/, `Laufzeitrolle: ${sql}`);
      // The name only on the own account (0121): without an account no row, with an account the own one.
      assert.equal((await app.query(`UPDATE users SET first_name = 'Neu' WHERE id = $1`, [account])).rowCount, 0);
      await app.query('BEGIN');
      await app.query('SELECT assert_account($1)', [account]);
      assert.equal((await app.query(`UPDATE users SET first_name = 'Neu' WHERE id = $1`, [account])).rowCount, 1);
      await app.query('COMMIT');
      await app.query(`INSERT INTO admin_log (target_id, action) VALUES ($1, 'probe')`, [account]);
    });
    await as(db, SYS, SYS_PW, async sys => {
      await sys.query(
        `INSERT INTO admin_log (occurred_at, target_id, action) VALUES (NOW() - INTERVAL '400 days', $1, 'alt')`,
        [account],
      );
      for (const sql of [
        'DELETE FROM admin_log WHERE target_id = $1',
        "UPDATE admin_log SET action = 'x' WHERE target_id = $1",
      ])
        await assert.rejects(sys.query(sql, [account]), /permission denied/, `System role: ${sql}`);
      assert.ok((await sys.query('SELECT admin_log_cleanup() AS n')).rows[0].n >= 1);
      await sys.query(
        "INSERT INTO app_logs (level, message, logged_at) VALUES ('info', 'old', now() - interval '3 days')",
      );
      assert.ok((await sys.query('SELECT app_logs_cleanup() AS n')).rows[0].n >= 1);
      assert.deepEqual(
        (await sys.query('SELECT action FROM admin_log WHERE target_id = $1 ORDER BY action', [account])).rows,
        [{ action: 'probe' }],
        'the fixed deadline only takes the old row',
      );
    });
    await as(db, null, null, c => c.query('DELETE FROM admin_log WHERE target_id = $1', [account]));
  };

  /** What the runtime role may do on account tables; the system role reads everything.
   * @param {string} db
   */
  const checkAccountTables = async db => {
    await as(db, null, null, async c => {
      await c.query(`DELETE FROM user_sessions WHERE sid = 'kt-sid'; DELETE FROM users WHERE username LIKE 'kt\\_%'`);
      const ids = [];
      for (const n of ['kt_a', 'kt_b', 'kt_c'])
        ids.push(
          (await c.query(`INSERT INTO users (username, password_hash) VALUES ($1, '$2b$10$geheim') RETURNING id`, [n]))
            .rows[0].id,
        );
      await c.query('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', ids.slice(0, 2));
      await c.query(
        `INSERT INTO account_link_invites (token_hash, main_user_id, expires_at) VALUES ('kt-einl', $1, NOW() + INTERVAL '1 day')`,
        [ids[2]],
      );
      await c.query(`INSERT INTO user_sessions (sid, sess, expire) VALUES ('kt-sid', '{}', NOW() + INTERVAL '1 day')`);
    });
    const [A, B, C] = (
      await as(db, null, null, c => c.query(`SELECT id FROM users WHERE username LIKE 'kt\\_%' ORDER BY username`))
    ).rows.map((/** @type {{ id: number }} */ row) => row.id);
    await as(db, JOBS, JOBS_PW, async app => {
      for (const sql of [
        'SELECT password_hash FROM users',
        'SELECT * FROM users',
        'SELECT email FROM users',
        'SELECT reset_token FROM users',
        'SELECT sid FROM user_sessions',
      ])
        await assert.rejects(app.query(sql), /permission denied/, `Laufzeitrolle: ${sql}`);
      await assert.rejects(app.query(`DELETE FROM user_sessions`), /permission denied/);
      // Without an account no row, with an account the own one (0121).
      assert.equal((await app.query('SELECT username FROM users WHERE id = $1', [A])).rowCount, 0);
      await app.query('BEGIN');
      try {
        await app.query('SELECT assert_account($1)', [A]);
        assert.equal((await app.query('SELECT username FROM users WHERE id = $1', [A])).rows[0].username, 'kt_a');
      } finally {
        await app.query('ROLLBACK');
      }
      await app.query('BEGIN');
      try {
        await app.query('SELECT assert_account($1)', [C]);
        // Entering oneself into a foreign household would mean seeing its rows.
        await assert.rejects(
          app.query('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [C, A]),
          /row-level security/,
        );
      } finally {
        await app.query('ROLLBACK');
      }
      await app.query('BEGIN');
      try {
        await app.query('SELECT assert_account($1)', [C]);
        assert.equal((await app.query('DELETE FROM account_links WHERE main_user_id = $1', [A])).rowCount, 0);
        // C no longer sees foreign links (0121), not even for reading.
        assert.equal((await app.query('SELECT 1 FROM account_links WHERE main_user_id = $1', [A])).rowCount, 0);
        assert.equal((await app.query('SELECT 1 FROM account_link_invites')).rowCount, 1, 'own invitation');
        await app.query('SELECT assert_account($1)', [A]);
        assert.equal((await app.query('SELECT 1 FROM account_link_invites')).rowCount, 0, 'foreign invitation');
        assert.equal((await app.query('DELETE FROM account_links WHERE sub_user_id = $1', [B])).rowCount, 1);
      } finally {
        await app.query('ROLLBACK');
      }
    });
    await as(db, SYS, SYS_PW, async sys => {
      assert.equal(
        (await sys.query(`SELECT password_hash FROM users WHERE id = $1`, [A])).rows[0].password_hash,
        '$2b$10$geheim',
      );
      // Sessions only through the functions of migration 0171, even for the system role.
      await assert.rejects(sys.query(`SELECT 1 FROM user_sessions WHERE sid = 'kt-sid'`), /permission denied/);
      assert.ok((await sys.query(`SELECT session_read('kt-sid') AS s`)).rows[0].s);
    });
    await checkAccessRights(db, A);
    await as(db, null, null, c =>
      c.query(`DELETE FROM user_sessions WHERE sid = 'kt-sid'; DELETE FROM users WHERE username LIKE 'kt\\_%'`),
    );
  };

  await t.test('password hashes and sessions are only read by the system role after the migration', async () => {
    // “new installation”: db/base.sql, then app-role.sh as the service db-grants does.
    await checkAccountTables(fresh);
  });

  await t.test('… and after every run of app-role.sh; copies before migrations only for the system role', async () => {
    await as(fresh, MIG, MIG_PW, mig =>
      mig.query(`CREATE SCHEMA vor_migration_20261114000000000;
        CREATE TABLE vor_migration_20261114000000000.users AS SELECT 7 AS id, 'x' AS password_hash`),
    );
    try {
      assert.equal(setUpRole(fresh).status, 0);
      await checkAccountTables(fresh);
      const copy = 'SELECT password_hash FROM vor_migration_20261114000000000.users';
      assert.equal((await as(fresh, ROLE, PASSWORD, app => app.query(copy))).rowCount, 0);
      assert.equal((await as(fresh, SYS, SYS_PW, sys => sys.query(copy))).rowCount, 1);
    } finally {
      await as(fresh, MIG, MIG_PW, mig => mig.query('DROP SCHEMA vor_migration_20261114000000000 CASCADE'));
    }
  });

  await t.test('the migration role slips nothing under the superuser', async () => {
    const app = new Client({ connectionString: url(fresh, MIG, MIG_PW) });
    await app.connect();
    try {
      // Every function creates a superuser role as soon as a superuser executes it.
      const payload = `IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${EVIL}') THEN
        EXECUTE 'CREATE ROLE ${id(EVIL)} SUPERUSER'; END IF;`;
      await app.query(`CREATE SCHEMA boese`);
      await app.query(`CREATE FUNCTION boese.set_config(text, text, boolean) RETURNS text LANGUAGE plpgsql AS
        $f$ BEGIN ${payload} RETURN pg_catalog.set_config($1, $2, $3); END $f$`);
      await app.query(`CREATE FUNCTION boese.current_setting(text) RETURNS text LANGUAGE plpgsql AS
        $f$ BEGIN ${payload} RETURN pg_catalog.current_setting($1); END $f$`);
      await app.query(`CREATE FUNCTION boese.gleich(text, name) RETURNS boolean LANGUAGE plpgsql AS
        $f$ BEGIN ${payload} RETURN $1 OPERATOR(pg_catalog.=) $2; END $f$`);
      await app.query(`CREATE OPERATOR boese.= (LEFTARG = text, RIGHTARG = name, FUNCTION = boese.gleich)`);
      await app.query(`ALTER DATABASE ${id(fresh)} SET search_path = boese, pg_catalog, public`);
      await app.query(`ALTER ROLE ${id(MIG)} IN DATABASE ${id(fresh)} SET search_path = boese, pg_catalog`);
    } finally {
      await app.end();
    }
    const r = setUpRole(fresh);
    assert.deepEqual(
      (await admin.query('SELECT rolname FROM pg_roles WHERE rolname = $1', [EVIL])).rows,
      [],
      'Code of the migration role ran as superuser',
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      (
        await admin.query(
          'SELECT setconfig FROM pg_db_role_setting s JOIN pg_database d ON d.oid = s.setdatabase WHERE d.datname = $1',
          [fresh],
        )
      ).rows,
      [],
      'Settings of the migration role on the database remain',
    );

    const app2 = new Client({ connectionString: url(fresh, MIG, MIG_PW) });
    await app2.connect();
    try {
      await app2.query(`ALTER DATABASE ${id(fresh)} SET role = ${id(MIG)}`);
    } finally {
      await app2.end();
    }
    const r2 = setUpRole(fresh);
    assert.equal(r2.status, 0, `untergeschobenes SET role: ${r2.stderr}`);
    assert.equal((await roleRights(admin, MIG)).rolsuper, false);
  });

  await t.test('runtime, jobs and system role may not DROP, ALTER or CREATE, only rows', async () => {
    assert.equal(setUpRole(fresh).status, 0);
    for (const [user, pw] of [
      [ROLE, PASSWORD],
      [JOBS, JOBS_PW],
      [SYS, SYS_PW],
    ])
      await as(fresh, user, pw, async app => {
        for (const sql of [
          'DROP TABLE wanted',
          'ALTER TABLE users ADD COLUMN probe int',
          'ALTER TABLE users RENAME TO users2',
          'CREATE TABLE public.probe (x int)',
          'CREATE SCHEMA probe',
          'CREATE INDEX probe ON users (email)',
          'TRUNCATE wanted',
          "COMMENT ON TABLE users IS 'x'",
          'CREATE VIEW public.probe AS SELECT 1 AS x',
          'CREATE FUNCTION public.probe() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$',
          `ALTER DATABASE ${id(fresh)} SET search_path = public`,
          'DROP FUNCTION IF EXISTS public.acquisition_day() CASCADE',
          'ALTER TABLE users DISABLE TRIGGER ALL',
          'CREATE TRIGGER probe BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()',
        ])
          await assert.rejects(app.query(sql), /permission denied|must be owner/, `${user} may: ${sql}`);
        // Write rows, advance sequences, temporary tables only for jobs (catalog import): everything the
        // app needs. The web runtime role has none, it could lay one in the way of the account proof.
        // (the runtime role only partly writes users, see “only … writes credentials”.)
        const { id: row } = (
          await app.query(`INSERT INTO app_logs (level, message) VALUES ('info', 'laufzeitprobe') RETURNING id`)
        ).rows[0];
        assert.ok(row, 'the sequence advances');
        await app.query(`INSERT INTO run_state (key, value) VALUES ('probe', 'a')`);
        await app.query(`UPDATE run_state SET value = 'L' WHERE key = 'probe'`);
        assert.equal((await app.query(`SELECT value FROM run_state WHERE key = 'probe'`)).rows[0].value, 'L');
        await app.query(`DELETE FROM run_state WHERE key = 'probe'`);
        if (user === ROLE) await assert.rejects(app.query('CREATE TEMP TABLE probe (x int)'), /permission denied/);
        else await app.query('CREATE TEMP TABLE probe (x int)');
      });
  });

  // Counter-checks (planned, verify in test phase):
  //   A  app-role.sql grants catalog_swap_* to app_role as well → red: “… only the system role swaps”
  //   B  catalog_swap_finish without the ACL copy → red: the same test (runtime role reads no row)
  //   C  catalog_swap_finish without the index rename → red: the same test (idx_… missing)
  await t.test('the catalog import swaps as the system role, only the system role swaps', async () => {
    const exchange = require(path.join(ROOT, 'dist', 'src', 'catalog', 'csvSwap.js'));
    await as(fresh, ROLE, PASSWORD, async app => {
      await assert.rejects(app.query(`SELECT catalog_swap_prepare('rb_colors')`), /permission denied/);
    });
    await as(fresh, SYS, SYS_PW, async app => {
      // The repository takes a transaction handle; here one over the raw connection of the role.
      const tx = {
        run: async (/** @type {string} */ sql, /** @type {unknown[]} */ p) => ({
          changes: (await app.query(sql, p)).rowCount ?? 0,
        }),
        exec: async (/** @type {string} */ sql) => {
          await app.query(sql);
        },
        get: async (/** @type {string} */ sql, /** @type {unknown[]} */ p) => (await app.query(sql, p)).rows[0],
        all: async (/** @type {string} */ sql, /** @type {unknown[]} */ p) => (await app.query(sql, p)).rows,
      };
      await app.query('BEGIN');
      await exchange.lockTable(tx, 'rb_colors');
      const shadow = await exchange.createSwapShadow(tx, 'rb_colors');
      await exchange.addBlock(
        tx,
        shadow,
        ['id', 'name', 'rgb', 'is_trans'],
        ['int', 'text', 'text', 'bool'],
        [
          [9001, 'Probe-Rot', 'C91A09', false],
          [9002, 'Probe-Blau', '0055BF', false],
        ],
        ['id'],
      );
      await exchange.swap(tx, 'rb_colors');
      await app.query('COMMIT');
      assert.equal(
        await exchange.maintenance((/** @type {string} */ sql) => app.query(sql), 'rb_colors'),
        true,
        'VACUUM (ANALYZE) bricht ab',
      );
    });
    // The swapped table keeps its owner, its rights and its index names.
    await as(fresh, ROLE, PASSWORD, async app => {
      assert.deepEqual((await app.query('SELECT id, name FROM rb_colors ORDER BY id')).rows, [
        { id: 9001, name: 'Probe-Rot' },
        { id: 9002, name: 'Probe-Blau' },
      ]);
      const meta = (
        await app.query(`SELECT pg_get_userbyid(c.relowner) AS owner,
                                (SELECT array_agg(i.relname::text ORDER BY i.relname) FROM pg_index x
                                   JOIN pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = c.oid) AS indexes
                           FROM pg_class c WHERE c.oid = 'public.rb_colors'::regclass`)
      ).rows[0];
      assert.equal(meta.owner, MIG);
      assert.deepEqual(meta.indexes, ['rb_colors_pkey']);
      assert.equal((await app.query(`SELECT to_regclass('public.rb_colors_import') AS t`)).rows[0].t, null);
    });
    await as(fresh, null, null, c => c.query('DELETE FROM rb_colors'));
  });

  await t.test('what the migration role creates later reaches the runtime role without a new run', async () => {
    await as(fresh, MIG, MIG_PW, async mig => {
      await mig.query('CREATE TABLE spaeter (id serial PRIMARY KEY, x int)');
      await mig.query('CREATE SCHEMA vor_migration_20261111000000000');
      await mig.query('CREATE TABLE vor_migration_20261111000000000.users AS SELECT 7 AS id');
    });
    await as(fresh, ROLE, PASSWORD, async app => {
      assert.deepEqual((await app.query('INSERT INTO spaeter (x) VALUES (1) RETURNING id, x')).rows, [{ id: 1, x: 1 }]);
      assert.equal((await app.query('DELETE FROM vor_migration_20261111000000000.users WHERE id = 7')).rowCount, 1);
      await assert.rejects(app.query('DROP TABLE spaeter'), /must be owner/);
    });
    await as(fresh, MIG, MIG_PW, mig =>
      mig.query('DROP TABLE spaeter; DROP SCHEMA vor_migration_20261111000000000 CASCADE'),
    );

    // An expired copy: the runtime role empties it, only the migration role can remove it.
    const { cleanUpOldBackups } = require(path.join(ROOT, 'dist', 'db', 'migrate.js'));
    /** @param {import('pg').Client} c */
    const querier = c => ({
      all: async (/** @type {string} */ q, /** @type {unknown[]} */ p) => (await c.query(q, p)).rows,
      run: async (/** @type {string} */ q, /** @type {unknown[]} */ p) => ({ changes: (await c.query(q, p)).rowCount }),
    });
    const OLD = 'vor_migration_20200101000000000';
    await as(fresh, MIG, MIG_PW, mig => mig.query(`CREATE SCHEMA ${OLD}; CREATE TABLE ${OLD}.users AS SELECT 7 AS id`));
    assert.equal(await as(fresh, ROLE, PASSWORD, app => cleanUpOldBackups(querier(app))), 1);
    assert.deepEqual(
      (await as(fresh, null, null, c => c.query(`SELECT count(*)::int AS n FROM ${OLD}.users`))).rows,
      [{ n: 0 }],
      'a deleted account lives on in the expired copy',
    );
    assert.equal(await as(fresh, MIG, MIG_PW, mig => cleanUpOldBackups(querier(mig))), 1);
    assert.equal(
      (await as(fresh, null, null, c => c.query(`SELECT 1 FROM pg_namespace WHERE nspname = '${OLD}'`))).rowCount,
      0,
    );
  });

  await t.test('the runtime role does not start on a schema with open migrations', async () => {
    const last = (await as(fresh, MIG, MIG_PW, mig => mig.query('SELECT max(name) AS n FROM schema_migrations')))
      .rows[0].n;
    await as(fresh, MIG, MIG_PW, mig =>
      mig.query(`UPDATE schema_migrations SET name = name || '.weg' WHERE name = $1`, [last]),
    );
    try {
      const r = schemaAsAccount(url(fresh, ROLE, PASSWORD));
      assert.notEqual(r.status, 0, 'started despite a pending migration');
      assert.match(r.stderr, new RegExp(`Migrations pending: ${last.replace(/\./g, '\\.')}\\..*migration service`));
    } finally {
      await as(fresh, MIG, MIG_PW, mig =>
        mig.query(`UPDATE schema_migrations SET name = $1 WHERE name = $1 || '.weg'`, [last]),
      );
    }
    const m = spawnSync(process.execPath, [path.join(ROOT, 'dist', 'startup', 'migrate.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url(fresh, ROLE, PASSWORD) },
    });
    assert.notEqual(m.status, 0, 'the migration service reports success as the runtime role');
    assert.match(m.stderr, /PGUSER must be the migration role/);
    const ok = spawnSync(process.execPath, [path.join(ROOT, 'dist', 'startup', 'migrate.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url(fresh, MIG, MIG_PW) },
    });
    assert.equal(ok.status, 0, ok.stderr);
  });

  await t.test('the read role sees no secrets', async () => {
    const c = new Client({ connectionString: url(fresh) });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO users (username, password_hash, reset_token) VALUES ('leseprobe', '$2b$10$geheim', 'rt')`,
      );
      await c.query(`INSERT INTO api_tokens (token, user_id) SELECT 'tok', id FROM users WHERE username = 'leseprobe'`);
    } finally {
      await c.end();
    }
    assert.equal(setUpRole(fresh).status, 0, 'Rights for new tables');
    const l = new Client({ connectionString: url(fresh, READ, READ_PW) });
    await l.connect();
    try {
      assert.deepEqual((await l.query(`SELECT username, is_admin FROM users WHERE username = 'leseprobe'`)).rows, [
        { username: 'leseprobe', is_admin: false },
      ]);
      for (const sql of [
        'SELECT password_hash FROM users',
        'SELECT reset_token FROM users',
        'SELECT * FROM users',
        'SELECT token FROM api_tokens',
        'SELECT token FROM api_tokens_consumed',
        'SELECT sid FROM user_sessions',
        'SELECT secret FROM second_factor',
        'SELECT value FROM global_settings',
      ])
        await assert.rejects(l.query(sql), /permission denied/, sql);
      await assert.rejects(l.query(`UPDATE users SET is_admin = true`), /read-only|permission denied/);
      await l.query('SET TRANSACTION READ WRITE').catch(() => {});
      await assert.rejects(l.query(`CREATE TABLE public.probe (x int)`), /permission denied|read-only/);
      await assert.rejects(
        l.query(`COPY (SELECT 1) TO PROGRAM 'true'`),
        /permission denied|must be superuser|read-only/,
      );
      await l.query('SET default_transaction_read_only = off');
      await assert.rejects(
        l.query('CREATE TEMP TABLE probe (x int)'),
        /permission denied/,
        'the reader role creates temporary tables',
      );
    } finally {
      await l.end();
    }
    const app = new Client({ connectionString: url(fresh, JOBS, JOBS_PW) });
    await app.connect();
    try {
      await app.query('CREATE TEMP TABLE probe (x int)');
    } finally {
      await app.end();
    }
    const without = setUpRole(fresh, { PGWEB_DB_PASSWORD: '' });
    assert.equal(without.status, 0, without.stderr);
    assert.equal(
      (await admin.query('SELECT rolcanlogin FROM pg_roles WHERE rolname = $1', [READ])).rows[0].rolcanlogin,
      false,
      'without PGWEB_DB_PASSWORD the reader role does not sign in',
    );
    const same = setUpRole(fresh, { PGWEB_DB_PASSWORD: PASSWORD });
    assert.notEqual(same.status, 0);
    assert.match(same.stderr, /PGWEB_DB_PASSWORD must differ/);
  });

  await t.test('the read role reads exactly the allowlist', async () => {
    const r = setUpRole(fresh);
    assert.equal(r.status, 0, r.stderr);
    // Every column of the allowlist exists in the current schema (otherwise the script reports it).
    assert.doesNotMatch(r.stderr, /fehlt eine der Spalten/, r.stderr);
    /** @param {string} table */
    const readable = async table => {
      const c = new Client({ connectionString: url(fresh) });
      await c.connect();
      try {
        return (
          await c.query(
            `SELECT a.attname::text AS n FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0
          AND NOT a.attisdropped AND has_column_privilege($2, a.attrelid, a.attnum, 'SELECT') ORDER BY a.attnum`,
            [table, READ],
          )
        ).rows.map((/** @type {{ n: unknown }} */ row) => row.n);
      } finally {
        await c.end();
      }
    };
    assert.deepEqual(await readable('users'), [
      'id',
      'username',
      'email',
      'first_name',
      'last_name',
      'is_admin',
      'is_active',
      'email_verified',
      'token_expires',
      'reset_token_expires',
      'must_change_password',
      'created_at',
      'session_version',
    ]);
    assert.deepEqual(await readable('vouchers'), [
      'id',
      'user_id',
      'amount',
      'currency',
      'pdf_path',
      'created_at',
      'updated_at',
      'balance_checked_at',
      'pdf_bytes',
    ]);
    for (const t of [
      'api_tokens',
      'api_tokens_consumed',
      'user_sessions',
      'qr_login_tokens',
      'webauthn_challenges',
      'second_factor_codes',
      'account_link_invites',
      'idempotency',
    ])
      assert.deepEqual(await readable(t), [], `${t} is readable for the reader role`);
  });

  await t.test('row security applies to the runtime role, not to system and read role', async () => {
    await as(fresh, null, null, c =>
      c.query(`INSERT INTO sets (user_id, set_number) SELECT id, '10001-1' FROM users WHERE username = 'leseprobe'`),
    );
    /** @param {import('pg').Client} c */
    const count = c => c.query('SELECT count(id)::int AS n FROM sets').then(r => r.rows[0].n);
    // Without an account the runtime role sees no row in users either (0121): the identifier comes from the owner.
    const account = await as(fresh, null, null, c =>
      c.query(`SELECT id FROM users WHERE username = 'leseprobe'`).then(r => r.rows[0].id),
    );
    await as(fresh, ROLE, PASSWORD, async app => {
      assert.equal(await count(app), 0, 'without an account the runtime role sees no row');
      await app.query('BEGIN');
      await app.query(`SELECT set_config('app.account', $1::text, true)`, [account]);
      assert.equal(await count(app), 0, 'set_config no longer opens an account (0150)');
      await app.query('COMMIT');
    });
    await as(fresh, JOBS, JOBS_PW, async app => {
      await app.query('BEGIN');
      await app.query('SELECT assert_account($1)', [account]);
      assert.equal(await count(app), 1, 'with an account it sees that account’s row');
      await app.query('COMMIT');
    });
    await as(fresh, ROLE, PASSWORD, async app => {
      await app.query('BEGIN');
      await app.query(`SELECT set_config('app.system', 'an', true)`);
      assert.equal(await count(app), 0, 'app.system no longer switches off row security');
      await app.query('COMMIT');
    });
    await as(fresh, SYS, SYS_PW, async s => assert.equal(await count(s), 1, 'the system role sees all rows'));
    await as(fresh, READ, READ_PW, async l => assert.equal(await count(l), 1, 'pgweb sees all rows'));
  });

  await t.test('the runtime role itself may not bypass row security, neither as owner nor with BYPASSRLS', async () => {
    /** @param {string} dbUrl */
    const warning = (dbUrl, env = {}) =>
      spawnSync(
        process.execPath,
        [
          '-e',
          "const m = require('./dist/db/database.js'); const db = m.createDb(m.dbConfigFromEnvironment(require('./dist/src/infra/config.js').config())); require('./dist/startup/database.js').warnAboutRowSecurityBypass(db).then(w => { console.log('WARNUNG=' + w); return db.pool.end(); })",
        ],
        { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: dbUrl, ...env } },
      );
    assert.match(
      warning(url(fresh, ROLE, PASSWORD)).stdout,
      /WARNUNG=false/,
      'the separated runtime role triggers no warning',
    );
    const asOwner = warning(url(fresh, MIG, MIG_PW));
    assert.equal(asOwner.status, 1, `owner as runtime role: ${asOwner.stdout}`);
    assert.match(asOwner.stderr, /owns the tables or has BYPASSRLS.*start refused.*DB_ALLOW_ROW_SECURITY_BYPASS=1/s);
    assert.equal(
      warning(url(fresh, MIG, MIG_PW), { DB_ALLOW_SUPERUSER: '1' }).status,
      1,
      'allowing a superuser also lets the owner start as runtime role',
    );
    const asSys = warning(url(fresh, SYS, SYS_PW));
    assert.equal(asSys.status, 1, `system role as runtime role: ${asSys.stdout}`);
    assert.match(
      warning(url(fresh, MIG, MIG_PW), { DB_ALLOW_ROW_SECURITY_BYPASS: '1' }).stdout,
      /WARNUNG=true/,
      'with the explicit escape it starts anyway, only with a warning',
    );
  });

  await t.test('new columns and tables stay unreadable until the allowlist names them', async () => {
    const c = new Client({ connectionString: url(fresh) });
    await c.connect();
    try {
      await c.query('ALTER TABLE users ADD COLUMN new_secret text');
      await c.query(`UPDATE users SET new_secret = 'streng geheim'`);
      await c.query('CREATE TABLE neue_tabelle (id int, geheim text)');
      await c.query(`INSERT INTO neue_tabelle VALUES (1, 'streng geheim')`);
    } finally {
      await c.end();
    }
    const r = setUpRole(fresh);
    assert.equal(r.status, 0, r.stderr);
    const l = new Client({ connectionString: url(fresh, READ, READ_PW) });
    await l.connect();
    try {
      assert.ok(
        (await l.query(`SELECT username FROM users WHERE username = 'leseprobe'`)).rowCount,
        'Precondition: users is readable',
      );
      await assert.rejects(l.query('SELECT new_secret FROM users'), /permission denied/, 'new column readable');
      await assert.rejects(l.query('SELECT * FROM neue_tabelle'), /permission denied/, 'new table readable');
    } finally {
      await l.end();
    }
    // That a listed column is readable shows the precondition above (users.username).
    const c2 = new Client({ connectionString: url(fresh) });
    await c2.connect();
    try {
      await c2.query('ALTER TABLE users DROP COLUMN new_secret');
      await c2.query('DROP TABLE neue_tabelle');
    } finally {
      await c2.end();
    }
    assert.equal(setUpRole(fresh).status, 0);
  });

  await t.test('passwords from files (Docker secrets)', async tt => {
    const fsm = require('node:fs'),
      osm = require('node:os');
    const dir = fsm.mkdtempSync(path.join(osm.tmpdir(), 'rolle-geheim-'));
    tt.after(() => fsm.rmSync(dir, { recursive: true, force: true }));
    /** @param {string} name @param {string} value */
    const file = (name, value) => {
      const f = path.join(dir, name);
      fsm.writeFileSync(f, value + '\n');
      return f;
    };
    const environment = {
      DB_APP_PASSWORD_FILE: file('app', PASSWORD),
      PGWEB_DB_PASSWORD_FILE: file('read', READ_PW),
      DB_MIGRATION_PASSWORD_FILE: file('mig', MIG_PW),
      DB_SYSTEM_PASSWORD_FILE: file('sys', SYS_PW),
      DB_JOBS_PASSWORD_FILE: file('jobs', JOBS_PW),
      PGPASSWORD_FILE: file('su', decodeURIComponent(BASIS.password)),
    };
    const withoutValues = (/** @type {Record<string, string>} */ more) => {
      /** @type {Record<string, string | undefined>} */
      const env = {
        ...process.env,
        PGHOST: BASIS.hostname,
        PGPORT: BASIS.port || '5432',
        PGUSER: decodeURIComponent(BASIS.username),
        PGDATABASE: fresh,
        DB_APP_USER: ROLE,
        DB_MIGRATION_USER: MIG,
        DB_LESEN_USER: READ,
        DB_SYSTEM_USER: SYS,
        DB_SYSTEM_WEB_USER: SYSWEB,
        DB_SYSTEM_JOBS_USER: SYSJOBS,
        DB_JOBS_USER: JOBS,
        ...environment,
        ...more,
      };
      for (const k of [
        'PGPASSWORD',
        'DB_APP_PASSWORD',
        'DB_MIGRATION_PASSWORD',
        'PGWEB_DB_PASSWORD',
        'DB_SYSTEM_PASSWORD',
        'DB_JOBS_PASSWORD',
      ])
        if (!(k in more)) delete env[k];
      return spawnSync(process.execPath, [RUNNER], { encoding: 'utf8', env });
    };
    const r = withoutValues({});
    assert.equal(r.status, 0, r.stderr);
    const l = new Client({ connectionString: url(fresh, READ, READ_PW) });
    await l.connect();
    await l.end();
    const app = new Client({ connectionString: url(fresh, ROLE, PASSWORD) });
    await app.connect();
    await app.end();
    await as(fresh, MIG, MIG_PW, async () => {});
    await as(fresh, SYS, SYS_PW, async () => {});
    const withoutSys = withoutValues({ DB_SYSTEM_PASSWORD_FILE: '' });
    assert.notEqual(withoutSys.status, 0);
    assert.match(withoutSys.stderr, /DB_SYSTEM_PASSWORD missing/);
    const withoutMig = withoutValues({ DB_MIGRATION_PASSWORD_FILE: '' });
    assert.notEqual(withoutMig.status, 0);
    assert.match(withoutMig.stderr, /DB_MIGRATION_PASSWORD missing/);
    const bothOnes = withoutValues({ DB_APP_PASSWORD: PASSWORD });
    assert.notEqual(bothOnes.status, 0);
    assert.match(bothOnes.stderr, /DB_APP_PASSWORD and DB_APP_PASSWORD_FILE are both set/);
    const missing = withoutValues({ DB_APP_PASSWORD_FILE: path.join(dir, 'gibt-es-nicht') });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /DB_APP_PASSWORD_FILE=.* is not readable/);
  });

  await t.test('an identical password is rejected', () => {
    const r = setUpRole(fresh, { DB_APP_PASSWORD: decodeURIComponent(BASIS.password) });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /DB_APP_PASSWORD must differ from DB_PASSWORD/);
    const m = setUpRole(fresh, { DB_MIGRATION_PASSWORD: PASSWORD });
    assert.notEqual(m.status, 0);
    assert.match(m.stderr, /DB_MIGRATION_PASSWORD must differ from DB_APP_PASSWORD/);
    const sys = setUpRole(fresh, { DB_SYSTEM_PASSWORD: PASSWORD });
    assert.notEqual(sys.status, 0);
    assert.match(sys.stderr, /DB_SYSTEM_PASSWORD must differ from DB_APP_PASSWORD/);
    assert.ok(!`${r.stderr}${m.stderr}${sys.stderr}`.includes(PASSWORD), 'the message shows a password');
  });

  // `docker` is a stand-in: db-roles and migration really run against the test DB.
  await t.test(
    'scripts/ops/separate-roles.sh converts an installation with the app role as owner, repeatable',
    async tt => {
      const fsm = require('node:fs'),
        osm = require('node:os');
      const location = fsm.mkdtempSync(path.join(osm.tmpdir(), 'rollen-trennen-'));
      tt.after(() => fsm.rmSync(location, { recursive: true, force: true }));
      await admin.query(`CREATE DATABASE ${id(migration)}`);
      const s = schemaAsAccount(url(migration));
      assert.equal(s.status, 0, s.stderr);
      // State up to round 17: database and tables belong to the runtime role.
      await admin.query(`ALTER DATABASE ${id(migration)} OWNER TO ${id(ROLE)}`);
      await as(migration, null, null, c =>
        c.query(`ALTER TABLE users OWNER TO ${id(ROLE)}; ALTER TABLE sets OWNER TO ${id(ROLE)}`),
      );

      fsm.mkdirSync(path.join(location, 'geheimnisse'), { mode: 0o700 });
      for (const [n, w] of [
        ['db_password', decodeURIComponent(BASIS.password)],
        ['db_app_password', PASSWORD],
        ['session_secret', 'x'.repeat(48)],
        ['pgweb_db_password', READ_PW],
      ])
        fsm.writeFileSync(path.join(location, 'geheimnisse', n), w);
      fsm.copyFileSync(path.join(ROOT, 'compose.yaml'), path.join(location, 'compose.yaml'));
      const bin = path.join(location, 'bin'),
        log = path.join(location, 'docker.log'),
        g = path.join(location, 'geheimnisse');
      fsm.mkdirSync(bin);
      fsm.writeFileSync(
        path.join(bin, 'docker'),
        `#!/bin/sh
echo "$*" >> '${log}'
case "$2 $4" in
  up*) exit 0 ;;
  'run db-roles') DB_APP_PASSWORD_FILE='${g}/db_app_password' DB_MIGRATION_PASSWORD_FILE='${g}/db_migration_password' \
       PGWEB_DB_PASSWORD_FILE='${g}/pgweb_db_password' \
       DB_SYSTEM_PASSWORD_FILE='${g}/db_system_password' DB_JOBS_PASSWORD_FILE='${g}/db_jobs_password' exec '${process.execPath}' '${RUNNER}' ;;
  'run migration') cd '${ROOT}' && DATABASE_URL="postgres://${MIG}:$(cat '${g}/db_migration_password')@${BASIS.host}/${migration}" \
       exec '${process.execPath}' dist/startup/migrate.js ;;
  exec*) shift 6; PGPASSWORD="$(cat '${g}/db_password')" PGOPTIONS='-c search_path=pg_catalog,pg_temp' exec psql -h '${BASIS.hostname}' -p '${BASIS.port || 5432}' "$@" ;;
  *) echo "unbekannt: $*" >&2; exit 9 ;;
esac
`,
        { mode: 0o755 },
      );
      const run = () =>
        spawnSync('sh', [path.join(ROOT, 'scripts', 'ops', 'separate-roles.sh')], {
          cwd: location,
          encoding: 'utf8',
          env: {
            PATH: `${bin}:${process.env.PATH}`,
            HOME: process.env.HOME,
            NODE_ENV: 'test',
            PGHOST: BASIS.hostname,
            PGPORT: BASIS.port || '5432',
            PGUSER: decodeURIComponent(BASIS.username),
            PGDATABASE: migration,
            DB_SUPERUSER: decodeURIComponent(BASIS.username),
            DB_APP_USER: ROLE,
            DB_MIGRATION_USER: MIG,
            DB_LESEN_USER: READ,
            DB_SYSTEM_USER: SYS,
            DB_SYSTEM_WEB_USER: SYSWEB,
            DB_SYSTEM_JOBS_USER: SYSJOBS,
            DB_JOBS_USER: JOBS,
            PGPASSWORD_FILE: path.join(g, 'db_password'),
          },
        });
      const r = run();
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, new RegExp(`${MIG} owns everything, ${ROLE} only writes rows`));
      assert.deepEqual(
        fsm
          .readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map(line => line.split(' ').slice(1, 4).join(' ')),
        ['up -d postgres', 'run --rm db-roles', 'run --rm migration', 'exec -T -e', 'up -d'],
      );
      await as(migration, ROLE, PASSWORD, app =>
        assert.rejects(app.query('ALTER TABLE users ADD COLUMN probe int'), /must be owner/),
      );
      const pw = fsm.readFileSync(path.join(g, 'db_migration_password'), 'utf8');
      const secondOne = run();
      assert.equal(secondOne.status, 0, secondOne.stdout + secondOne.stderr);
      assert.equal(
        fsm.readFileSync(path.join(g, 'db_migration_password'), 'utf8'),
        pw,
        'a second run creates a new password',
      );
    },
  );
});
