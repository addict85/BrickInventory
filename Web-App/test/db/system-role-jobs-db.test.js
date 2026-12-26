/**
 * The jobs system role (postgres/app-role.sh): the system context of the jobs service, which parses foreign CSV,
 * PDF and images, reaches rows across accounts by one named policy `system_jobs` per table in JOBS_TABLES instead
 * of BYPASSRLS. The sign-in challenges only the web process touches, the session store and a new table without an
 * entry keep their row security; copies before migrations get the policy, because the jobs re-encrypt and empty
 * them. A jobs process refuses a system role that lifts row security.
 *
 * Counter-checks (20.12.2026, not yet run; each alone):
 *   A  the jobs system role back to BYPASSRLS in app-role.sh → red: “no BYPASSRLS …” and “the challenges of the
 *      sign-in stay closed …” (the row is seen)
 *   B  the policy loop for `system_jobs` left out → red: “across accounts by the policy …” (0 instead of 2 rows) and
 *      “the policies stand exactly on JOBS_TABLES”
 *   C  webauthn_challenges added to JOBS_TABLES → red: “the policies stand exactly …” and “the challenges …”
 *   D  the copies left out of the policy loop → red: “a copy before migrations …” (0 rows)
 *   E  checkJobsSystemRole() returning early → red: “a jobs process refuses a system role with BYPASSRLS”
 *   F  hasSystemPolicy() without 'system_jobs' → red: “the system frame acts with the jobs system role”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip, noDb } = require('../helpers/db');
const { roles, asRole } = require('../helpers/roles');
const { grantsAsInProduction } = require('../helpers/app-role');
const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));
const db = S.testData();
const { checkJobsSystemRole, StartRefused } = _req('startup/database.js');
const { createDb } = _req('db/database.js');

const EXPECTED_POLICIES = [
  ...['account_link_invites', 'account_links', 'admin_takeovers', 'api_budget', 'api_tokens', 'api_tokens_consumed'],
  ...['bl_mapping_custom', 'device_keys', 'household_former_links', 'idempotency', 'import_journal'],
  ...['import_status', 'instructions', 'list_changes'],
  ...['jobs', 'minifig_acquisitions', 'minifig_custom', 'minifigs', 'part_acquisitions', 'part_color_custom'],
  ...['part_custom', 'parts', 'parts_summary', 'parts_summary_removed', 'parts_summary_state'],
  ...['parts_version_user', 'passkeys'],
  ...['pdf_tickets', 'price_alerts', 'qr_login_tokens', 'request_keys', 'request_proof_nonces', 'second_factor'],
  ...[
    'second_factor_codes',
    'set_acquisitions',
    'set_import_journal',
    'set_missing_parts',
    'sets',
    'share_access_log',
    'share_codes',
  ],
  ...['share_image_grants', 'share_sessions', 'shares', 'storage_locations', 'trash', 'user_settings', 'users'],
  ...['vouchers', 'wanted'],
].sort();
const P = process.pid;

test('jobs system role', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const template = process.env.TEST_DB_TEMPLATE;
  const su = process.env.TEST_DB_SU_URL;
  if (!template || !su) {
    noDb(t, new Error('without a test run (scripts/test-run.js) no jobs system role'));
    return;
  }
  const r = roles(template);
  const asJobsSystem = new Client({ connectionString: asRole(su, r.systemjobs) });
  await asJobsSystem.connect();
  /** @type {number[]} */
  const ids = [];
  for (const n of ['a', 'b'])
    ids.push(
      (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [`sjr_${n}_${P}`])).id,
    );
  const copy = `pre_migration_20261220000${String(P % 1_000_000).padStart(6, '0')}`;
  t.after(async () => {
    await asJobsSystem.end().catch(() => {});
    await db.run(`DROP SCHEMA IF EXISTS ${copy} CASCADE`).catch(() => {});
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  for (const uid of ids)
    await db.run('INSERT INTO storage_locations (user_id, name) VALUES ($1, $2)', [uid, `Ort ${P}`]);
  await db.run(
    `INSERT INTO webauthn_challenges (challenge, user_id, purpose, expires_at)
     VALUES ($1, $2, 'login', NOW() + INTERVAL '5 minutes')`,
    [`sjr-${P}`, ids[0]],
  );

  await t.test('no BYPASSRLS, found by its comment', async () => {
    const row = await db.get(
      `SELECT rolbypassrls AS bypass, rolsuper AS superuser, shobj_description(oid, 'pg_authid') AS comment
         FROM pg_roles WHERE rolname = $1`,
      [r.systemjobs.name],
    );
    assert.deepEqual(row, { bypass: false, superuser: false, comment: 'BrickInventory: Jobs-Systemrolle' });
  });

  await t.test('the policies stand exactly on JOBS_TABLES', async () => {
    const rows = await db.all(
      `SELECT c.relname AS t FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
        WHERE p.polname = 'system_jobs' AND c.relnamespace = 'public'::regnamespace ORDER BY 1`,
    );
    assert.deepEqual(
      rows.map(x => x.t),
      EXPECTED_POLICIES,
    );
  });

  await t.test('across accounts by the policy', async () => {
    const n = (
      await asJobsSystem.query('SELECT count(*)::int AS n FROM storage_locations WHERE user_id = ANY($1)', [ids])
    ).rows[0].n;
    assert.equal(n, 2);
  });

  await t.test('the challenges of the sign-in stay closed, the session store too', async () => {
    const seen = await asJobsSystem.query('SELECT 1 FROM webauthn_challenges WHERE challenge = $1', [`sjr-${P}`]);
    assert.equal(seen.rows.length, 0);
    await assert.rejects(asJobsSystem.query('SELECT 1 FROM user_sessions LIMIT 1'), /permission denied/);
  });

  await t.test('a copy before migrations is readable for the re-encryption', async () => {
    await db.run(`CREATE SCHEMA ${copy}`);
    await db.run(`CREATE TABLE ${copy}.storage_locations AS TABLE public.storage_locations`);
    await db.run(`ALTER TABLE ${copy}.storage_locations ENABLE ROW LEVEL SECURITY`);
    grantsAsInProduction();
    const n = (
      await asJobsSystem.query(`SELECT count(*)::int AS n FROM ${copy}.storage_locations WHERE user_id = ANY($1)`, [
        ids,
      ])
    ).rows[0].n;
    assert.equal(n, 2);
  });

  await t.test('the system frame acts with the jobs system role', async () => {
    const access = createDb({
      connection: { connectionString: process.env.TEST_DATABASE_URL },
      system: { connectionString: asRole(su, r.systemjobs) },
      pool: { max: 2 },
    });
    t.after(() => access.pool.end().catch(() => {}));
    assert.equal(await access.systemFrameActs(), true);
    assert.deepEqual(await access.systemRoleEscapes(), { escapes: false, superuser: false });
    await checkJobsSystemRole(access, { jobs: true, operation: true, allowed: false, superuserAllowed: false });
  });

  await t.test('a jobs process refuses a system role with BYPASSRLS', async () => {
    // The test runs' system role is the old one with BYPASSRLS (helpers/own-db.js).
    const access = S.testAccess();
    const o = { jobs: true, operation: true, allowed: false, superuserAllowed: false };
    await assert.rejects(checkJobsSystemRole(access, o), StartRefused);
    await checkJobsSystemRole(access, { ...o, allowed: true });
    await checkJobsSystemRole(access, { ...o, jobs: false });
  });
});
