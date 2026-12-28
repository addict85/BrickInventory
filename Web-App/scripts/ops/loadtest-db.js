'use strict';

// The load test's database: schema and roles as in production (postgres/app-role.sh). The rows are seeded as
// superuser; everything measured connects as the web process does, or row security would cost nothing.
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'postgres', 'app-role.sh');

/** The variable app-role.sh reads for each role, and the role's suffix. */
const KINDS = {
  app: 'DB_APP',
  own: 'DB_MIGRATION',
  system: 'DB_SYSTEM',
  systemweb: 'DB_SYSTEM_WEB',
  systemjobs: 'DB_SYSTEM_JOBS',
  jobs: 'DB_JOBS',
};

/** @typedef {{ name: string, password: string }} Role */
/** @typedef {Record<keyof typeof KINDS, Role> & { read: string }} Roles */

/** Named after the database, so two runs on one server do not meet; the hash keeps two long names apart that
 * begin alike. The passwords live for this run only.
 * @param {string} url @returns {Roles} */
function rolesFor(url) {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  const hash = crypto.createHash('sha256').update(name).digest('hex').slice(0, 8);
  const stem = `loadtest_${name.replace(/\W/g, '_').slice(0, 30)}_${hash}`;
  const entries = Object.keys(KINDS).map(k => [
    k,
    { name: `${stem}_${k}`, password: crypto.randomBytes(18).toString('hex') },
  ]);
  return /** @type {Roles} */ ({ ...Object.fromEntries(entries), read: `${stem}_read` });
}

/** The same address with another role. @param {string} url @param {Role} role */
function asRole(url, role) {
  const u = new URL(url);
  u.username = role.name;
  u.password = role.password;
  return u.toString();
}

/** Creates the roles and their grants; before the migrations and again after them, as db-roles and db-grants do.
 * @param {string} url @param {Roles} roles */
function applyRoles(url, roles) {
  const u = new URL(url);
  /** @type {NodeJS.ProcessEnv} */
  const env = {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    DB_LESEN_USER: roles.read,
    PGWEB_DB_PASSWORD: '',
  };
  for (const [kind, variable] of Object.entries(KINDS)) {
    const role = roles[/** @type {keyof typeof KINDS} */ (kind)];
    env[`${variable}_USER`] = role.name;
    env[`${variable}_PASSWORD`] = role.password;
  }
  const r = spawnSync('sh', [SCRIPT], { encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(`postgres/app-role.sh: ${r.stderr || r.error}`);
}

/** Empties the database and builds schema and roles as in production; the rows are the caller's.
 * @param {string} url @param {Roles} roles @param {(access: Record<string, string>) => any} accessWith */
async function freshDatabase(url, roles, accessWith) {
  const { Client } = require('pg');
  const admin = new Client({ connectionString: url });
  await admin.connect();
  await admin.query('DROP SCHEMA IF EXISTS guest_read, public CASCADE; CREATE SCHEMA public');
  await admin.end();
  applyRoles(url, roles);
  const owner = accessWith({ DATABASE_URL: asRole(url, roles.own) });
  await owner.initSchemaOnce();
  await owner.pool.end();
  applyRoles(url, roles);
}

const LEFT_BEHIND = 'BrickInventory: left behind by a load test';

/** The roles go with the run; the database and its rows stay, owned by the superuser again. A closed pool's
 * backends still drop their temporary tables for a moment: only then nothing depends on the roles any more.
 * @param {string} url @param {Roles} roles */
async function dropRoles(url, roles) {
  const { Client } = require('pg');
  const c = new Client({ connectionString: url });
  await c.connect();
  const names = [...Object.keys(KINDS).map(k => roles[/** @type {keyof typeof KINDS} */ (k)].name), roles.read];
  try {
    for (let i = 0; i < 100; i++) {
      const { rows } = await c.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = ANY($1)', [
        names,
      ]);
      if (!rows[0].n) break;
      await new Promise(r => setTimeout(r, 100));
    }
    await c.query(`REASSIGN OWNED BY "${roles.own.name}" TO CURRENT_USER`);
    for (const name of names) {
      await c.query(`DROP OWNED BY "${name}"`);
      await dropRole(c, name);
    }
    const { rows } = await c.query(
      `SELECT rolname AS name FROM pg_roles WHERE rolname LIKE 'loadtest\\_%' AND shobj_description(oid, 'pg_authid') = $1`,
      [LEFT_BEHIND],
    );
    for (const { name } of rows) if (!names.includes(name)) await dropRole(c, name);
  } finally {
    await c.end();
  }
}

/** Roles belong to the server: migrations running in another database meanwhile grant rights there to every role
 * that looks like the application's. Such a role cannot go, and those rights are not this run's to take. It stays
 * without a login and without the comment those migrations look for, until a later run finds it free.
 * @param {import('pg').Client} c @param {string} name */
async function dropRole(c, name) {
  try {
    await c.query(`DROP ROLE IF EXISTS "${name}"`);
  } catch (e) {
    // 2BP01: other objects depend on it.
    if (/** @type {{ code?: string }} */ (e).code !== '2BP01') throw e;
    await c.query(`ALTER ROLE "${name}" NOLOGIN PASSWORD NULL; COMMENT ON ROLE "${name}" IS '${LEFT_BEHIND}'`);
  }
}

/** The environment of a web process (`app`, `systemweb`) or of the jobs service (`jobs`, `systemjobs`).
 * @param {string} url @param {Roles} roles @param {'web' | 'jobs'} process */
function environmentOf(url, roles, process) {
  const [role, system] = process === 'web' ? [roles.app, roles.systemweb] : [roles.jobs, roles.systemjobs];
  return { DATABASE_URL: asRole(url, role), PGSYSTEM_USER: system.name, PGSYSTEM_PASSWORD: system.password };
}

module.exports = { rolesFor, freshDatabase, dropRoles, environmentOf };
