'use strict';
/**
 * startup/databaseRoles.ts against one database as the base's superuser, as the services db-roles and
 * db-grants run it (base-grants-db holds postgres/app-role.sh to the same result). db/base.sql carries no grants, so a schema a test builds anew gets the rights of
 * the web system role and the read role only from here, like production after the migrations.
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { roles } = require('./roles');

const RUNNER = path.join(__dirname, '..', '..', 'dist', 'startup', 'databaseRoles.js');

/**
 * Parallel files alter the same cluster-wide roles; PostgreSQL then may refuse one ALTER ROLE
 * with “tuple concurrently updated”, which a second attempt does not meet.
 * @param {string} basis superuser URL @param {string} database @param {ReturnType<typeof roles>} r
 */
function runAppRole(basis, database, r) {
  const u = new URL(basis);
  /** @type {import('node:child_process').SpawnSyncReturns<string> | null} */
  let last = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    last = spawnSync(process.execPath, [RUNNER], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PGHOST: u.hostname,
        PGPORT: u.port || '5432',
        PGUSER: decodeURIComponent(u.username),
        PGPASSWORD: decodeURIComponent(u.password),
        PGDATABASE: database,
        DB_APP_USER: r.app.name,
        DB_APP_PASSWORD: r.app.password,
        DB_MIGRATION_USER: r.own.name,
        DB_MIGRATION_PASSWORD: r.own.password,
        DB_SYSTEM_USER: r.system.name,
        DB_SYSTEM_PASSWORD: r.system.password,
        DB_SYSTEM_WEB_USER: r.systemweb.name,
        DB_SYSTEM_WEB_PASSWORD: r.systemweb.password,
        DB_SYSTEM_JOBS_USER: r.systemjobs.name,
        DB_SYSTEM_JOBS_PASSWORD: r.systemjobs.password,
        DB_JOBS_USER: r.jobs.name,
        DB_JOBS_PASSWORD: r.jobs.password,
        DB_LESEN_USER: r.read.name,
        PGWEB_DB_PASSWORD: '',
      },
    });
    if (last.status === 0) return;
    if (!/concurrently/.test(last.stderr)) break;
  }
  throw new Error(`databaseRoles.js on ${database}: ${last?.stderr}`);
}

/** After a test rebuilt the schema of its own copy (helpers/own-db.js); outside the runner nothing to do. */
function grantsAsInProduction() {
  const { TEST_DB_TEMPLATE: template, TEST_DB_BASIS: basis, TEST_DB_OWN: own } = process.env;
  if (template && basis && own) runAppRole(basis, own, roles(template));
}

module.exports = { runAppRole, grantsAsInProduction };
