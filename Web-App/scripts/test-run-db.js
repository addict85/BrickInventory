'use strict';

// The template database the test files copy, with roles and schema as in production, and its removal.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { roles, asRole } = require(path.join(ROOT, 'test', 'helpers', 'roles.js'));

/** @param {string} url @param {string} name */
const withDb = (url, name) => {
  const u = new URL(url);
  u.pathname = '/' + name;
  return u.toString();
};

/** @param {string} s */
const id = s => `"${s.replace(/"/g, '""')}"`;

/**
 * The template every test database is copied from: roles and schema as in production.
 * @param {string} basis
 * @returns {Promise<{ admin: import('pg').Client, template: string }>}
 */
async function createTemplate(basis) {
  const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
  const template = `${decodeURIComponent(new URL(basis).pathname.slice(1))}_template`;
  const admin = new Client({ connectionString: basis });
  await admin.connect();
  await cleanUp(admin, basis, template, true);
  await admin.query(`CREATE DATABASE ${id(template)}`);
  // As in production: first the roles (db-roles), then the schema as owner (migration).
  const r = roles(template);
  createRoles(basis, template, r);
  execFileSync(
    process.execPath,
    [
      '-e',
      "const { db, services } = require('./dist/startup/wiring.js').wireProcess(); require('./dist/startup/database.js').schemaReady(db, services).then(() => db.pool.end()).catch(e => { console.error(e); process.exit(1); })",
    ],
    {
      cwd: ROOT,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, DATABASE_URL: asRole(withDb(basis, template), r.own) },
    },
  );
  // The read role only gets its columns once the tables are in place (as at the next `compose up`).
  createRoles(basis, template, r);
  // As after the first start of the jobs service: a web process would otherwise wait for the re-encryption.
  const v = new Client({ connectionString: withDb(basis, template) });
  await v.connect();
  const { LEGACY_STOCK_BRAND } = require(path.join(ROOT, 'dist', 'startup', 'database.js'));
  await v.query(`INSERT INTO run_state (key, value) VALUES ($1, 'test template') ON CONFLICT DO NOTHING`, [
    LEGACY_STOCK_BRAND,
  ]);
  await v.end();
  return { admin, template };
}

/** postgres/app-role.sh against the template, as the base's superuser.
 * @param {string} basis @param {string} template @param {ReturnType<typeof roles>} r */
function createRoles(basis, template, r) {
  require(path.join(ROOT, 'test', 'helpers', 'app-role.js')).runAppRole(basis, template, r);
}

/**
 * Delete copies of an earlier run and (with `alsoTemplate`) the template,
 * plus databases and roles that tests created under the same stem
 * (test/helpers/test-names.js). Roles afterwards: they can own databases.
 */
async function cleanUp(
  /** @type {import('pg').Client} */ admin,
  /** @type {string} */ basis,
  /** @type {string} */ template,
  alsoTemplate = false,
) {
  const { rows } = await admin.query(
    `SELECT datname FROM pg_database WHERE datname LIKE $1 || '\\_%' OR ($2 AND datname = $1)`,
    [template, alsoTemplate],
  );
  for (const r of rows) await admin.query(`DROP DATABASE IF EXISTS ${id(r.datname)} WITH (FORCE)`);
  const roles = await admin.query(`SELECT rolname FROM pg_roles WHERE rolname LIKE $1 || '\\_%'`, [template]);
  for (const r of roles.rows) {
    await dropOwned(admin, basis, r.rolname).catch((/** @type {Error} */ e) =>
      console.warn(`[test-run] privileges of ${r.rolname} stay: ${e.message}`),
    );
    await admin
      .query(`DROP ROLE IF EXISTS ${id(r.rolname)}`)
      .catch((/** @type {Error} */ e) => console.warn(`[test-run] role ${r.rolname} stays: ${e.message}`));
  }
}

/**
 * DROP ROLE fails while the role still holds grants: migrations grant catalog tables to every
 * web system role on the server, so on a shared server other databases name ours too.
 * DROP OWNED only acts in the connected database, hence once per database with a dependency.
 * @param {import('pg').Client} admin @param {string} basis @param {string} role
 */
async function dropOwned(admin, basis, role) {
  const { rows } = await admin.query(
    `SELECT DISTINCT d.datname FROM pg_shdepend s JOIN pg_database d ON d.oid = s.dbid
      WHERE s.refobjid = (SELECT oid FROM pg_roles WHERE rolname = $1) AND d.datallowconn`,
    [role],
  );
  const { Client } = require(path.join(ROOT, 'node_modules', 'pg'));
  for (const { datname } of rows) {
    const c = new Client({ connectionString: withDb(basis, datname) });
    await c.connect();
    try {
      await c.query(`DROP OWNED BY ${id(role)}`);
    } finally {
      await c.end();
    }
  }
}

module.exports = { createTemplate, cleanUp };
