/**
 * npm run seed: a household to look at and to measure by hand, with accounts a person can sign in to and the
 * environment a server needs to run on it as the application's own roles.
 *
 * Counter-checks (each alone):
 *   A  the account_links insert left out of seedHousehold() → red (no household)
 *   B  the size not passed on (seedHousehold with DEFAULTS) → red (400 loose parts instead of 160)
 *   C  writeEnvironments() without `mode` → red (the passwords of the roles are readable by others)
 *
 * @superuser: the script empties the database and creates the roles the server runs as.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Client } = require('pg');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const _req = require('../helpers/sources').buildAndRequire();
const { accessOrSkip } = require('../helpers/db');
const { dropRoles, rolesFor } = require('../../scripts/ops/loadtest-db');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'ops', 'seed.js');

test('the seed script fills a household to sign in to', async t => {
  if (!(await accessOrSkip(t, _req, { runMigrate: false }))) return;
  const url = String(process.env.DATABASE_URL);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-test-'));
  const args = ['--sets', '20', '--parts-per-set', '10', '--manual-parts', '160', '--history-days', '60', '--out', out];
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, TEST_DATABASE_URL: url },
    timeout: 120_000,
  });
  t.after(async () => {
    fs.rmSync(out, { recursive: true, force: true });
    await dropRoles(url, rolesFor(url));
  });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(
    r.stdout,
    /Accounts \(password \S+\): loadtest-user, loadtest-partner, loadtest-child, loadtest-stranger/,
  );

  const file = path.join(out, 'web.env');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const env = Object.fromEntries(
    fs
      .readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  assert.equal(env.ROLE, 'web');
  const query = async (/** @type {string} */ address, /** @type {string} */ sql) => {
    const c = new Client({ connectionString: address });
    await c.connect();
    return c.query(sql).finally(() => c.end());
  };
  // The server's role sees no row without an account: it is none of those that skip row security.
  assert.equal((await query(String(env.DATABASE_URL), 'SELECT count(*)::int AS n FROM sets')).rows[0].n, 0);
  const { rows } = await query(
    url,
    `SELECT (SELECT count(*)::int FROM parts WHERE source = 'manual') AS parts,
            (SELECT count(*)::int FROM minifigs WHERE source = 'manual') AS figs,
            (SELECT count(*)::int FROM account_links l JOIN users u ON u.id = l.main_user_id
              WHERE u.username = 'loadtest-user') AS linked`,
  );
  assert.deepEqual(rows[0], { parts: 160, figs: 300, linked: 2 });
});
