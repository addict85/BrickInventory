'use strict';
/**
 * The roles of a test run as in production (postgres/app-role.sh): owner
 * (migrations, test data), runtime role (app), jobs role (app plus assert_account), system role
 * (BYPASSRLS), web system role (no table with row security, the owner's `sys_*` functions instead; the system
 * context of the HTTP requests), jobs system role (policies `system_jobs`, the system context of the jobs
 * service in production; test/db/system-role-jobs-db.test.js). A
 * superuser would bypass row security; a missing system context would stay invisible.
 * The names depend on the template so that parallel runs on one server do not meet.
 */

/** @param {string} template */
function roles(template) {
  /** @param {string} kind */
  const r = kind => ({ name: `${template}_role_${kind}`, password: `test-${template}-${kind}` });
  return {
    own: r('own'),
    app: r('app'),
    jobs: r('jobs'),
    system: r('system'),
    systemweb: r('systemweb'),
    systemjobs: r('systemjobs'),
    read: r('read'),
  };
}

/** The same address with another role. @param {string} url @param {{ name: string, password: string }} role */
function asRole(url, role) {
  const u = new URL(url);
  u.username = encodeURIComponent(role.name);
  u.password = encodeURIComponent(role.password);
  return u.toString();
}

/** Does the file run as superuser? The marker `@superuser` stands in its header. @param {string} source */
const asSuperuser = source => /^\s*(\*|\/\/)\s*@superuser\b/m.test(source);

module.exports = { roles, asRole, asSuperuser };
