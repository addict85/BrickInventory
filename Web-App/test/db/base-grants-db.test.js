/**
 * db/base.sql comes from pg_dump without privileges, so the grants that migrations gave to the roles of
 * postgres/app-role.sh are not in it. A new database (base.sql, then app-role.sh as in compose: before
 * and after the migration service) must still end with exactly the rights of a database that went through
 * the migrations one by one: table, column, sequence, function, schema and database privileges, default
 * privileges, row security, policies, owners, view options and role memberships; and the same start rows.
 * The one-by-one database starts from test/fixtures/base-until-0112.sql, the image before the
 * regeneration; 0001-baseline.sql alone does not build a schema (the early start stages are gone).
 *
 * The migrated database runs app-role.sh only before the migrations, as every update did: what it
 * holds is what the migrations granted. The read role is left out there; only app-role.sh gives it
 * columns, and the second check compares everything after one more run.
 *
 * Counter-checks (measured 06.12.2026, each alone, then reverted):
 *   A  in app-role.sh the line `set_aliases: rows` deleted from WEB_TABLES → red: “what the migrations
 *      granted …” (SELECT/INSERT/UPDATE/DELETE on set_aliases only in the migrated database, from 0145)
 *   B  in app-role.sh the loop granting the sequences of WEB_TABLES deleted → red: the same check
 *      (app_logs_id_seq, auftraege_id_seq … USAGE only in the migrated database, from 0119)
 *   C  in app-role.sh `GRANT EXECUTE ON FUNCTION public.admin_log_cleanup()` deleted → red: both
 *      (EXECUTE for the system role only in the migrated database, from 0117)
 *   D  in app-role.sh `email_revert_to` deleted from the columns the runtime role may not read → red:
 *      “what the migrations granted …” (0140 revoked it; before this change every run granted it back)
 *   E  the INSERT lines of job_types deleted from db/base.sql (as the snapshot left them out while it
 *      still named the table auftrags_arten) → red: “… and the same start data”
 *   F  (19.12.2026) the replay without the web system role's former BYPASSRLS → red: “what the migrations
 *      granted …” (0119 and 0145 no longer find the role: the migrated database lacks the grants)
 *   G  in src/infra/databaseRoles.ts the names of the `web` and `read` roles swapped (`setting`) → red: “what
 *      the migrations granted …” (the services' way gives the read role the web role's tables)
 *
 * Prerequisite: TEST_DATABASE_URL with superuser (creates databases and roles) and psql from 15 (\getenv).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { noDb, missingPrecondition } = require('../helpers/db');
const { testName, cleanRemainder, id } = require('../helpers/test-names');

const ROOT = path.join(__dirname, '..', '..');
const BASIS = new URL(
  process.env.TEST_DB_BASIS || process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest',
);
const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
require('../helpers/sources').buildAndRequire();

const prefix = testName('grants');
/** @type {Record<string, { name: string, password: string }>} */
const ROLES = {
  app: { name: `${prefix}_app`, password: `app-${process.pid}-x` },
  mig: { name: `${prefix}_mig`, password: `mig-${process.pid}-x` },
  sys: { name: `${prefix}_sys`, password: `sys-${process.pid}-x` },
  web: { name: `${prefix}_web`, password: `web-${process.pid}-x` },
  read: { name: `${prefix}_read`, password: `read-${process.pid}-x` },
  jobs: { name: `${prefix}_jobs`, password: `jobs-${process.pid}-x` },
  sysjobs: { name: `${prefix}_sysjobs`, password: `sysjobs-${process.pid}-x` },
};
/** @param {string} db @param {{ name: string; password: string; }} [role] */
const url = (db, role) => {
  const u = new URL(BASIS);
  u.pathname = '/' + db;
  if (role) {
    u.username = role.name;
    u.password = role.password;
  }
  return u.toString();
};

/** The new database takes the services' way, the migrated one the script for installations without Docker:
 * equal rights below then also hold the two callers of app-role.sql together.
 * @param {string} db */
function appRole(db) {
  const [command, file] = db.endsWith('_fresh')
    ? [process.execPath, 'dist/startup/databaseRoles.js']
    : ['sh', 'postgres/app-role.sh'];
  const r = spawnSync(command, [path.join(ROOT, file)], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PGHOST: BASIS.hostname,
      PGPORT: BASIS.port || '5432',
      PGUSER: decodeURIComponent(BASIS.username),
      PGPASSWORD: decodeURIComponent(BASIS.password),
      PGDATABASE: db,
      DB_APP_USER: ROLES.app.name,
      DB_APP_PASSWORD: ROLES.app.password,
      DB_MIGRATION_USER: ROLES.mig.name,
      DB_MIGRATION_PASSWORD: ROLES.mig.password,
      DB_SYSTEM_USER: ROLES.sys.name,
      DB_SYSTEM_PASSWORD: ROLES.sys.password,
      DB_SYSTEM_WEB_USER: ROLES.web.name,
      DB_SYSTEM_WEB_PASSWORD: ROLES.web.password,
      DB_LESEN_USER: ROLES.read.name,
      PGWEB_DB_PASSWORD: ROLES.read.password,
      DB_JOBS_USER: ROLES.jobs.name,
      DB_JOBS_PASSWORD: ROLES.jobs.password,
      DB_SYSTEM_JOBS_USER: ROLES.sysjobs.name,
      DB_SYSTEM_JOBS_PASSWORD: ROLES.sysjobs.password,
    },
  });
  assert.equal(r.status, 0, `${file}: ${r.stderr}`);
}

/** As the migration service: node with the built database layer, as the migration role.
 * @param {string} db
 * @param {string} code
 */
function asMigration(db, code) {
  const r = spawnSync(process.execPath, ['-e', code], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: url(db, ROLES.mig) },
  });
  assert.equal(r.status, 0, r.stderr);
}

const ONE_BY_ONE = `
const fs = require('node:fs');
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.DATABASE_URL });
c.connect()
  .then(() => c.query(fs.readFileSync('test/fixtures/base-until-0112.sql', 'utf8')))
  .then(() => require('./dist/db/migrate.js').runMigrations(c))
  .then(() => c.end())
  .catch(e => { console.error(e); process.exit(1); });`;
const FROM_BASE = `
const m = require('./dist/db/database.js');
const db = m.createDb(m.dbConfigFromEnvironment(require('./dist/src/infra/config.js').config()));
db.initSchemaOnce().then(() => db.pool.end()).catch(e => { console.error(e); process.exit(1); });`;

/** Every privilege-like fact of schema public as text lines, roles by their part in the app. */
const RIGHTS = `
WITH r(sym, oid) AS (VALUES ('app', $1::regrole::oid), ('mig', $2::regrole::oid), ('sys', $3::regrole::oid),
                            ('web', $4::regrole::oid), ('read', $5::regrole::oid), ('jobs', $6::regrole::oid),
                            ('PUBLIC', 0::oid)),
acl AS (
  SELECT 'table ' || c.relname AS obj, a.*
    FROM pg_class c, aclexplode(COALESCE(c.relacl, acldefault((CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END)::"char", c.relowner))) a
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
  UNION ALL
  SELECT 'column ' || c.relname || '.' || at.attname, a.*
    FROM pg_attribute at JOIN pg_class c ON c.oid = at.attrelid, aclexplode(at.attacl) a
   WHERE c.relnamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'function ' || p.oid::regprocedure::text, a.*
    FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f'::"char", p.proowner))) a
   WHERE p.pronamespace = 'public'::regnamespace
     AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'schema public', a.* FROM pg_namespace n, aclexplode(COALESCE(n.nspacl, acldefault('n'::"char", n.nspowner))) a
   WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'database', a.* FROM pg_database d, aclexplode(COALESCE(d.datacl, acldefault('d'::"char", d.datdba))) a
   WHERE d.datname = current_database()
  UNION ALL
  SELECT 'default ' || da.defaclobjtype::text || ' of ' || COALESCE((SELECT sym FROM r WHERE r.oid = da.defaclrole), 'other'), a.*
    FROM pg_default_acl da, aclexplode(da.defaclacl) a
)
SELECT acl.obj || ': ' || g.sym || ' ' || acl.privilege_type || CASE WHEN acl.is_grantable THEN ' with grant' ELSE '' END
       || ' by ' || COALESCE(o.sym, 'other') AS line
  FROM acl JOIN r g ON g.oid = acl.grantee LEFT JOIN r o ON o.oid = acl.grantor
UNION ALL
SELECT 'policy ' || tablename || '.' || policyname || ' ' || cmd || ' ' || permissive || ' ' || roles::text
       || ' using ' || COALESCE(qual, '-') || ' check ' || COALESCE(with_check, '-')
  FROM pg_policies WHERE schemaname = 'public'
UNION ALL
SELECT 'row security ' || relname || CASE WHEN relforcerowsecurity THEN ' forced' ELSE '' END
  FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relrowsecurity
UNION ALL
SELECT 'owner ' || c.relname || ' ' || COALESCE(r.sym, 'other')
  FROM pg_class c LEFT JOIN r ON r.oid = c.relowner
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
UNION ALL
SELECT 'owner ' || p.oid::regprocedure::text || ' ' || COALESCE(r.sym, 'other') || CASE WHEN p.prosecdef THEN ' definer' ELSE '' END
  FROM pg_proc p LEFT JOIN r ON r.oid = p.proowner
 WHERE p.pronamespace = 'public'::regnamespace AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
UNION ALL
SELECT 'view ' || relname || ' ' || COALESCE(reloptions::text, '-')
  FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'v'
UNION ALL
SELECT 'member ' || m.sym || ' of ' || COALESCE(g.sym, 'other')
  FROM pg_auth_members am JOIN r m ON m.oid = am.member LEFT JOIN r g ON g.oid = am.roleid
ORDER BY 1`;

/** @param {string} db */
async function rights(db) {
  const c = new Client({ connectionString: url(db) });
  await c.connect();
  try {
    const names = ['app', 'mig', 'sys', 'web', 'read', 'jobs'].map(k => ROLES[k].name);
    return (await c.query(RIGHTS, names)).rows.map((/** @type {{ line: unknown }} */ row) => row.line);
  } finally {
    await c.end();
  }
}

test('a database from db/base.sql has the rights of the migrated one', { timeout: 300_000 }, async t => {
  const admin = new Client({ connectionString: BASIS.toString() });
  try {
    await admin.connect();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const su = (await admin.query('SELECT rolsuper FROM pg_roles WHERE rolname = current_user')).rows[0]?.rolsuper;
  const psql = Number(spawnSync('psql', ['--version'], { encoding: 'utf8' }).stdout?.match(/(\d+)\./)?.[1] ?? 0);
  if (!su || psql < 15) {
    await admin.end();
    missingPrecondition(t, 'no superuser or psql below 15');
    return;
  }
  await cleanRemainder(admin, 'grants');
  const migrated = `${prefix}_migrated`;
  const fresh = `${prefix}_fresh`;
  t.after(async () => {
    for (const db of [migrated, fresh]) await admin.query(`DROP DATABASE IF EXISTS ${id(db)} WITH (FORCE)`);
    for (const r of [ROLES.jobs, ...Object.values(ROLES)])
      await admin.query(`DROP ROLE IF EXISTS ${id(r.name)}`).catch(() => {});
    await admin.end();
  });
  for (const db of [migrated, fresh]) await admin.query(`CREATE DATABASE ${id(db)}`);

  // The migrated database as the migrations left it: app-role.sh before them only, as db-roles
  // ran on every update. The new one as compose builds it: db-roles, migration, db-grants.
  appRole(migrated);
  // Until migration 0183 app-role.sh gave the web system role BYPASSRLS, and 0119–0160 find it by that to
  // grant its tables: the replay runs them as they ran then. The next app-role.sh run takes it back.
  await admin.query(`ALTER ROLE ${id(ROLES.web.name)} BYPASSRLS`);
  asMigration(migrated, ONE_BY_ONE);
  appRole(fresh);
  asMigration(fresh, FROM_BASE);
  appRole(fresh);

  // Only meaningful while the image holds migrations that grant: 0119 gives the web system role its tables.
  const image = fs.readFileSync(path.join(ROOT, 'db', 'base.sql'), 'utf8');
  assert.match(image, /'0119-systemrolle-web\.sql'/, 'db/base.sql no longer reaches 0119');

  await t.test('what the migrations granted, app-role.sh grants too', async () => {
    // The read role gets its columns from app-role.sh alone, once the tables exist. The jobs role is
    // younger than 0115–0121, which find roles by their privileges: in this replay they find it through
    // its membership in the runtime role; app-role.sh takes such direct grants back (next check).
    // The policies `system_web` and `system_jobs` are app-role.sh's own, not a migration's; the next check
    // compares them too.
    const notRead = (/** @type {string[]} */ lines) =>
      lines.filter(line => !/: (read|jobs) /.test(line) && !/^policy \S+\.system_(web|jobs) /.test(line));
    const want = notRead(await rights(migrated));
    assert.ok(
      want.includes('table set_aliases: web INSERT by mig') && want.includes('table admin_log: sys INSERT by mig'),
      'the migrated database lacks the grants this test is about',
    );
    assert.deepEqual(notRead(await rights(fresh)), want);
  });

  await t.test('… and a migrated database ends with the same rights after app-role.sh', async () => {
    appRole(migrated);
    const want = await rights(migrated);
    assert.ok(
      want.some((/** @type {string} */ line) => /^column users\.username: read SELECT/.test(line)),
      'the read role has no columns',
    );
    assert.deepEqual(await rights(fresh), want);
  });

  // pg_dump takes the start rows by table name; a renamed table would leave them out.
  await t.test('… and the same start data', async () => {
    const { BASE_DATA } = require(path.join(ROOT, 'scripts', 'generate', 'schema-snapshot.js'));
    /** @param {string} db */
    const rows = async db => {
      const c = new Client({ connectionString: url(db) });
      await c.connect();
      try {
        /** @type {Record<string, object[]>} */
        const out = {};
        for (const table of BASE_DATA) {
          // Times say when the database was built, not what it holds.
          const all = (await c.query(`SELECT * FROM ${id(table)} ORDER BY 1`)).rows;
          out[table] = all.map((/** @type {object} */ row) =>
            Object.fromEntries(Object.entries(row).filter(([, v]) => !(v instanceof Date))),
          );
        }
        return out;
      } finally {
        await c.end();
      }
    };
    const want = await rows(migrated);
    assert.ok(
      want.job_types.length > 0 && want.job_exclusive_locks.length > 0,
      'the migrated database has no start rows',
    );
    assert.deepEqual(await rows(fresh), want);
  });
});
