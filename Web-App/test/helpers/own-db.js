'use strict';
/**
 * Preloaded into every test file (scripts/test-run.js): an own copy of the template
 * so that files run in parallel without sharing rows, NOTIFY channels or locks.
 * The app connects like a process with ROLE=both as the jobs role (the runtime role plus
 * assert_account: jobs of an account run in the test process too, requests prove their session),
 * the system context as the system role (in HTTP requests as the web system role), the owner writes
 * test data (helpers/roles.js, sources.js). TEST_DB_WEB_URL is the web runtime role alone.
 * Files with the marker `@superuser` still run as superuser.
 */
// Only in the test runner's child and only once: started servers inherit the environment including the marker.
// Stryker runs each file without a runner around it, one after another (scripts/mutation.js), and kills it at the
// first failure: one fixed name, replaced by the next file, leaves no copies behind over thousands of mutants.
const oneAtATime = process.env.TEST_DB_ONE_AT_A_TIME === '1';
const template = process.env.TEST_DB_TEMPLATE;
if (
  (process.env.NODE_TEST_CONTEXT || oneAtATime) &&
  template &&
  process.env.TEST_DATABASE_URL &&
  !process.env.TEST_DB_OWN
) {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const path = require('node:path');
  const { roles, asRole, asSuperuser } = require('./roles');
  const tool = path.join(__dirname, 'test-db.js');
  const name = `${template}_${oneAtATime ? 'one' : process.pid}`;
  execFileSync(process.execPath, [tool, 'create', name, template], { stdio: 'inherit' });
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = '/' + name;
  const su = url.toString();
  const r = roles(template);
  const file = process.argv[1] ?? '';
  const source = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const superuser = asSuperuser(source);
  process.env.TEST_DB_SU_URL = su;
  process.env.TEST_DB_OWN_URL = superuser ? su : asRole(su, r.own);
  process.env.TEST_DATABASE_URL = superuser ? su : asRole(su, r.jobs);
  process.env.TEST_DB_WEB_URL = superuser ? su : asRole(su, r.app);
  if (!superuser) {
    process.env.PGSYSTEM_USER = r.system.name;
    process.env.PGSYSTEM_PASSWORD = r.system.password;
    process.env.PGSYSTEM_WEB_USER = r.systemweb.name;
    process.env.PGSYSTEM_WEB_PASSWORD = r.systemweb.password;
  }
  process.env.TEST_DB_OWN = name;
  process.on('exit', () => {
    try {
      execFileSync(process.execPath, [tool, 'drop', name], {
        stdio: 'ignore',
        env: { ...process.env, TEST_DATABASE_URL: process.env.TEST_DB_BASIS },
      });
    } catch {
      /* the run clears leftovers at the end (scripts/test-run.js) */
    }
  });
}
