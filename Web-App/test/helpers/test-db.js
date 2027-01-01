'use strict';
/**
 * Create and delete databases for the parallel test run, as a separate
 * process: the preloader (own-db.js) must be done synchronously before the
 * test file executes its first line.
 */
const path = require('node:path');
const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));

const { roles } = require('./roles');

const [, , command, name, template] = process.argv;
/** @param {string} s */
const id = s => `"${String(s).replace(/"/g, '""')}"`;

(async () => {
  const c = new Client({ connectionString: process.env.TEST_DB_BASIS || process.env.TEST_DATABASE_URL });
  await c.connect();
  try {
    if (command === 'create') {
      // TEMPLATE does not copy privileges on the database itself; they stand as in postgres/app-role.sh.
      const r = roles(template);
      // A copy under the same name is left over from a killed run.
      await c.query(`DROP DATABASE IF EXISTS ${id(name)} WITH (FORCE)`);
      await c.query(`CREATE DATABASE ${id(name)} TEMPLATE ${id(template)} OWNER ${id(r.own.name)}`);
      await c.query(`REVOKE TEMPORARY ON DATABASE ${id(name)} FROM PUBLIC`);
      await c.query(
        `GRANT CONNECT, TEMPORARY ON DATABASE ${id(name)} TO ${id(r.jobs.name)}, ${id(r.system.name)}, ${id(r.systemjobs.name)}`,
      );
      await c.query(`GRANT CONNECT ON DATABASE ${id(name)} TO ${id(r.app.name)}, ${id(r.systemweb.name)}`);
    } else if (command === 'drop') await c.query(`DROP DATABASE IF EXISTS ${id(name)} WITH (FORCE)`);
    else throw new Error(`unknown: ${command}`);
  } finally {
    await c.end();
  }
})().catch(e => {
  console.error(`[test-db] ${command} ${name}: ${e.message}`);
  process.exit(1);
});
