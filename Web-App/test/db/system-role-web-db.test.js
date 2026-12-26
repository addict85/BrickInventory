/**
 * The web system role (migration 0119): the system context of an HTTP request is carried by a role without
 * BYPASSRLS that holds no table with row security (0221–0225): accounts, sign-in, devices, household, account
 * settings and jobs only through the owner's `sys_*` functions, one account, hash or job per call; directly
 * only global settings, the login throttle, the admin log and tables without account reference.
 * Here the list and the real web process with it alone; testServer takes it everywhere.
 *
 * Counter-checks (measured 15.11.2026, each on its own):
 *   A  in 0119 'vouchers' into the list `account_id` → red: “… exactly these table privileges” and
 *      “… vouchers stay closed” (the query succeeds)
 *   B  in db/database.ts poolOfFrame() without `web` (always systemPool) → red: “requests
 *      take …” (current_user is the system role), “… vouchers stay closed” and “… from
 *      the copies …” (the copy is readable)
 *   C  in db/migrate.ts removeAccountFromBackups() again with DELETE per copy → red:
 *      “an account also disappears from the copies …” (0 instead of 2: the web role does not see the
 *      copies in the catalog and silently deletes nothing)
 *   D  in startup/database.ts prepareDatabase() without the branch `jobs === false` → red:
 *      “the web process starts …” (permission denied for table vouchers, no start)
 *   E  waitOnLegacyStock() returns immediately → red: “… waits for the re-encryption”
 *   F  in src/parts/summary.ts catalogFollowUpOnce() without the branch for `web` →
 *      red: “a request does not update the catalog itself …”
 *   G  the loop with REVOKE deleted in 0120 → red: “every view reads …” (the new view
 *      stands in the list with `web`)
 *   H  `security_invoker = true` deleted in 0120 → red in the same test (all three views
 *      „ohne security_invoker“; without the list comparison: „durch die Sicht nur das eigene
 *      Konto“, a also saw b)
 *   I  (08.12.2026) in app-role.sh the web system role left out of the REVOKE on assert_account and
 *      0150 without its REVOKE … FROM PUBLIC → red: “… exactly these table privileges” (assert: true)
 *   J  (08.12.2026) a request without a row in user_sessions → red: “a request does not update the
 *      catalog itself …” (Nicht angemeldet: the database proves the account from the session)
 *   K  (17.12.2026) `user_sessions: rows` back into WEB_TABLES of app-role.sh → red: “… exactly these
 *      table privileges”; checkWebSignInTables() returning early → red: “a web process starts only
 *      when its system role reaches no sign-in table directly”
 *   L  (17.12.2026) in checkWebSignInTables `superuser &&` dropped (the flag lets every role through) →
 *      red in the same test
 *   M  the web system role back to BYPASSRLS in app-role.sh → red: “… exactly these table privileges”
 *      (bypass: true) and “row security holds for the web role …” (the stray grant sees the row)
 *   N  the policy loop in app-role.sh left out → red: “without BYPASSRLS: exactly the granted tables …”
 *      (no policy; systemFrameActs false)
 *   O  `share_access_log: rows` back into WEB_TABLES → red: “… exactly these table privileges” and “… the
 *      share log only by function” (the SELECT succeeds)
 *   P  (20.12.2026, not yet run) `shares: rows` back into WEB_TABLES → red: “… exactly these table privileges” and
 *      “the shares only by function …” (the SELECT succeeds)
 *   Q  (20.12.2026, not yet run) `users: rows` back into WEB_TABLES of app-role.sh → red: app-role.sh itself (“has row
 *      security”); with the RAISE removed as well → red: “… exactly these table privileges”, “… no table with row
 *      security is granted” and “… vouchers and accounts stay closed as tables” (the SELECT succeeds)
 *   R  (20.12.2026, not yet run) in 0221 admin_proven() returning at once → red: “accounts only by function …”
 *      (sys_account_list(NULL) answers); the policy loop with `USING (true)` back into app-role.sh → red: “… without
 *      any policy system_web …”; hasSystemPolicy() without the function branch → red in the same test
 *      (systemFrameActs false)
 *   S  (26.12.2026) app_logs back to all row rights in WEB_TABLES → red: “the web system role has exactly these
 *      table privileges”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const sources = require('../helpers/sources');
const _req = sources.buildAndRequire();
const { noDb } = require('../helpers/db');
const { sleep } = require('../helpers/time');
const { portOf } = require('../helpers/server');
const db = sources.testData();
/** Tables with row security the web system role reached by `system_web USING (true)` until 0221–0225. */
const BY_FUNCTION = [
  ...['users', 'user_settings', 'api_tokens', 'api_tokens_consumed', 'passkeys', 'webauthn_challenges'],
  ...['qr_login_tokens', 'device_keys', 'device_nonces', 'step_up_challenges', 'step_up_approvals'],
  ...['request_keys', 'request_proof_nonces', 'account_links', 'account_link_invites', 'household_former_links'],
  ...['admin_takeovers', 'jobs', 'parts_version_user', 'valuation_version_user', 'sets', 'parts', 'minifigs'],
];
const { asRequest, asWebRequest, inSystemContext } = _req('src/infra/accountContext.js');

const WEB = process.env.PGSYSTEM_WEB_USER;
const FULL = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'].join(', ');
const WITH_ALL_RIGHT = [
  // installation settings and the login throttle
  ...['global_settings', 'rate_limit_attempts'],
  // without account reference: catalog, price and image stores, run state
  ...['api_calls', 'api_cadence', 'job_exclusive_locks', 'job_pauses', 'job_types'],
  ...['bl_mapping', 'catalog_cache', 'image_misses', 'image_wanted', 'run_state', 'minifig_parts_cache'],
  ...['minifig_price_cache', 'minifig_price_history', 'minifigs_catalog', 'part_catalog', 'part_color_catalog'],
  ...['part_price_cache', 'part_price_history', 'parts_catalog_pending', 'price_cache', 'price_history'],
  ...['rb_colors', 'rb_inventories', 'rb_inventory_minifigs', 'rb_inventory_parts', 'rb_part_categories'],
  ...['rb_parts', 'rb_sets', 'rb_themes', 'set_catalog', 'set_minifigs', 'set_parts', 'shared_instructions'],
  ...['subsets_cache', 'exchange_rates', 'set_aliases', 'barcode_sets'],
];
const EXPECTED = {
  ...Object.fromEntries(WITH_ALL_RIGHT.map(t => [t, FULL])),
  admin_log: 'SELECT, INSERT',
  app_logs: 'SELECT, INSERT',
  valuation_price_state: 'SELECT, UPDATE',
  set_minifigs_catalog: 'SELECT',
  set_parts_catalog: 'SELECT',
  // A price or catalog row the web process writes notes its key for the app's offline lists (0263).
  list_changes_global: 'SELECT, INSERT, UPDATE',
};

const freePort = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, () => {
      const p = portOf(s);
      s.close(() => r(p));
    });
  });

test('Web-Systemrolle', { concurrency: 1, timeout: 180_000 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }
  if (!WEB) {
    noDb(t, new Error('without a test run (scripts/test-run.js) no web system role'));
    return;
  }
  const access = sources.testAccess();
  t.after(() => db.pool.end().catch(() => {}));
  /** @param {() => Promise<any>} f */
  const inWeb = f => asWebRequest({}, () => inSystemContext('Test', f));

  await t.test('the web system role has exactly these table privileges', async () => {
    const lines = await db.all(
      `SELECT c.relname AS t, COALESCE(NULLIF(concat_ws(', ',
                CASE WHEN has_table_privilege($1, c.oid, 'SELECT') THEN 'SELECT' END,
                CASE WHEN has_table_privilege($1, c.oid, 'INSERT') THEN 'INSERT' END,
                CASE WHEN has_table_privilege($1, c.oid, 'UPDATE') THEN 'UPDATE' END,
                CASE WHEN has_table_privilege($1, c.oid, 'DELETE') THEN 'DELETE' END), ''),
              '(' || (SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) FROM pg_attribute a
                       WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                         AND has_column_privilege($1, c.oid, a.attnum, 'SELECT')) || ')') AS r
         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v')`,
      [WEB],
    );
    assert.ok(lines.length > 70, `only ${lines.length} tables`);
    const actual = Object.fromEntries(lines.filter(row => row.r !== null).map(row => [row.t, row.r]));
    assert.deepEqual(actual, EXPECTED);
    const fn = await db.get(
      `SELECT has_function_privilege($1, 'delete_account_from_backups(integer)', 'EXECUTE') AS copies,
              has_function_privilege($1, 'accounts_with_set(text)', 'EXECUTE') AS num,
              has_function_privilege($1, 'admin_log_cleanup()', 'EXECUTE') AS "cleanUp",
              has_function_privilege($1, 'assert_account(integer)', 'EXECUTE') AS "assert",
              has_function_privilege($1, 'account_proof_record(integer)', 'EXECUTE') AS record,
              has_function_privilege($1, 'share_log_access(integer, text, text, integer)', 'EXECUTE') AS "shareLog",
              (SELECT rolbypassrls FROM pg_roles WHERE rolname = $1) AS bypass`,
      [WEB],
    );
    assert.deepEqual(fn, {
      copies: true,
      num: true,
      cleanUp: false,
      assert: false,
      record: false,
      shareLog: true,
      bypass: false,
    });
    // Sessions and the second factor only through the functions of 0171, and those not for the runtime roles.
    const signIn = ['session_read(text)', 'session_write(text, json, timestamptz)', 'account_sessions(integer)'];
    signIn.push('account_sessions_end_versioned(integer, text, text, integer)', 'factor_secret(integer)');
    for (const f of signIn) {
      const who = await db.get(
        `SELECT has_function_privilege($1, $3, 'EXECUTE') AS web, has_function_privilege($2, $3, 'EXECUTE') AS app`,
        [WEB, decodeURIComponent(new URL(process.env.TEST_DB_WEB_URL ?? '').username), f],
      );
      assert.deepEqual(who, { web: true, app: false }, f);
    }
  });

  await t.test(
    'without BYPASSRLS and without any policy system_web: no table with row security is granted',
    async () => {
      const tables = await db.all(
        `SELECT c.relname AS t,
              (has_table_privilege($1, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
                OR has_any_column_privilege($1, c.oid, 'SELECT, INSERT, UPDATE')) AS granted
         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity
        ORDER BY 1`,
        [WEB],
      );
      assert.ok(
        tables.some(row => row.t === 'users'),
        'precondition: users has row security',
      );
      assert.deepEqual(
        tables.filter(row => row.granted).map(row => row.t),
        [],
      );
      const policies = await db.get(`SELECT count(*)::int AS n FROM pg_policy WHERE polname = 'system_web'`);
      assert.equal(policies.n, 0, 'no policy USING (true) for the web system role');
      assert.ok(await access.systemFrameActs(), 'the web process still accepts its system frame');
    },
  );

  await t.test(
    'row security holds for the web role on a table granted by hand, and the share log only by function',
    async tt => {
      const name = `ohne_umgehung_${process.pid}`;
      const a = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name])).id;
      tt.after(async () => {
        await db.run(`REVOKE SELECT ON wanted FROM ${WEB}`).catch(() => {});
        await db.run('DELETE FROM users WHERE id = $1', [a]);
      });
      await db.run(`INSERT INTO wanted (user_id, set_number) VALUES ($1, '10001-1')`, [a]);
      await db.run(`GRANT SELECT ON wanted TO ${WEB}`);
      // No BYPASSRLS, no policy for the role: the row policy's own lookup of the household (account_links)
      // is closed to it too (0221), so the query fails instead of showing a row.
      await assert.rejects(
        inWeb(() => access.get('SELECT count(*)::int AS n FROM wanted WHERE user_id = $1', [a])),
        /permission denied for table account_links/,
        'a stray grant opens no rows',
      );
      await assert.rejects(
        inWeb(() => access.get('SELECT count(*)::int AS n FROM share_access_log')),
        /permission denied/,
      );
    },
  );

  await t.test('the shares only by function (0220): one token or session hash per call', async tt => {
    const name = `freigabe_fn_${process.pid}`;
    const owner = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name]))
      .id;
    tt.after(() => db.run('DELETE FROM users WHERE id = $1', [owner]));
    const token = 'a'.repeat(63) + String(process.pid % 10);
    const id = (
      await db.get(
        `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
         VALUES ($1, 'gast@example.org', 'Gast', 'Besitzer', ARRAY['sets'], $2) RETURNING id`,
        [owner, token],
      )
    ).id;
    for (const table of ['shares', 'share_codes', 'share_sessions', 'share_image_grants'])
      await assert.rejects(
        inWeb(() => access.get(`SELECT 1 FROM ${table} LIMIT 1`)),
        /permission denied/,
        table,
      );
    const found = await inWeb(() => access.get('SELECT id, user_id FROM share_by_token($1)', [token]));
    assert.deepEqual(found, { id, user_id: owner });
    const app = decodeURIComponent(new URL(process.env.TEST_DB_WEB_URL ?? '').username);
    const may = await db.get(`SELECT has_function_privilege($1, 'share_by_token(text)', 'EXECUTE') AS app`, [app]);
    assert.equal(may.app, false, 'the runtime role does not call the guest functions');
  });

  await t.test(
    'a web process starts only when its system role reaches no table with row security directly',
    async () => {
      const { checkWebSignInTables } = _req('startup/database.js');
      await checkWebSignInTables(access, { jobs: false, operation: true });
      // A role that still holds the table rights (the owner here) makes the web process refuse to start.
      const { createDb, dbConfigFromEnvironment } = _req('db/database.js');
      const { config } = _req('src/infra/config.js');
      const owner = createDb({
        ...dbConfigFromEnvironment(config()),
        systemWeb: { connectionString: process.env.TEST_DB_OWN_URL },
      });
      t.after(() => owner.pool.end().catch(() => {}));
      await assert.rejects(
        checkWebSignInTables(owner, { jobs: false, operation: true }),
        /reaches user_sessions, second_factor, second_factor_codes, .*\busers\b.* directly/,
      );
      // DB_ALLOW_SUPERUSER lets only a superuser through, not an owner that merely kept its rights.
      await assert.rejects(
        checkWebSignInTables(owner, { jobs: false, operation: true, superuserAllowed: true }),
        /directly/,
      );
      await checkWebSignInTables(owner, { jobs: true, operation: true });
    },
  );

  await t.test('every view reads with the rights of the querying role, the web role only the named ones', async tt => {
    const name = `sicht_test_${process.pid}`;
    const a = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name])).id;
    const b = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [`${name}b`]))
      .id;
    tt.after(async () => {
      await db.run(`DROP VIEW IF EXISTS ${name}`);
      await db.run('DELETE FROM users WHERE id = ANY($1)', [[a, b]]);
      // 0119 grants its old list again; app-role.sh takes it back as db-grants does after the migrations.
      require('../helpers/app-role').grantsAsInProduction();
    });
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10001-1'), ($2, '10002-1')`, [a, b]);
    // A new view over an account table, afterwards 0119 again (UPGRADE.md#systemrolle-web) and 0120.
    await db.run(`CREATE VIEW ${name} AS SELECT user_id, set_number FROM sets`);
    // 0119 is history and still names table and column by their old
    // names (auftrags_arten.art); 0124 (applied long ago) would otherwise have renamed them
    // right afterwards, as with a real order of the migrations.
    await db.run('ALTER TABLE job_types RENAME COLUMN type TO art');
    await db.run('ALTER TABLE job_types RENAME TO auftrags_arten');
    await db.run(fs.readFileSync(path.join(ROOT, 'db/migrations/0119-systemrolle-web.sql'), 'utf8'));
    await db.run('ALTER TABLE auftrags_arten RENAME TO job_types');
    await db.run('ALTER TABLE job_types RENAME COLUMN art TO type');
    await db.run(
      fs.readFileSync(path.join(ROOT, 'db/migrations/0120-sichten-mit-rechten-der-abfragenden.sql'), 'utf8'),
    );
    const views = await db.all(
      `SELECT c.relname AS v, coalesce('security_invoker=true' = ANY (c.reloptions), false) AS invoker,
              has_table_privilege($1, c.oid, 'SELECT') AS web
         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' ORDER BY c.relname::text COLLATE "C"`,
      [WEB],
    );
    assert.deepEqual(
      views.map(s => `${s.v}${s.invoker ? '' : ' ohne security_invoker'}${s.web ? ' web' : ''}`),
      ['set_minifigs_catalog web', 'set_parts_catalog web', name],
    );
    const sees = await asRequest({ session: { userId: a } }, () =>
      access.all(`SELECT DISTINCT user_id FROM ${name} WHERE user_id = ANY($1)`, [[a, b]]),
    );
    assert.deepEqual(
      sees.map((/** @type {{ user_id: unknown }} */ row) => row.user_id),
      [a],
      'through the view only the own account',
    );
  });

  await t.test('requests take the web system role in the system context, otherwise the system role', async () => {
    assert.equal((await inWeb(() => access.get('SELECT current_user AS u'))).u, WEB);
    const without = await inSystemContext('Test', () => access.get('SELECT current_user AS u'));
    assert.equal(without.u, process.env.PGSYSTEM_USER);
  });

  await t.test('in the system context of a request vouchers and accounts stay closed as tables', async () => {
    await assert.rejects(
      inWeb(() => access.get('SELECT count(*) FROM vouchers')),
      /permission denied for table vouchers/,
    );
    for (const table of BY_FUNCTION)
      await assert.rejects(
        inWeb(() => access.get(`SELECT 1 FROM ${table} LIMIT 1`)),
        /permission denied/,
        table,
      );
  });

  await t.test(
    'accounts only by function (0221): one account per call, lists only for a proven administrator',
    async tt => {
      const name = `konto_fn_${process.pid}`;
      const admin = (
        await db.get(`INSERT INTO users (username, password_hash, is_admin) VALUES ($1, 'x', true) RETURNING id`, [
          name,
        ])
      ).id;
      tt.after(() => db.run('DELETE FROM users WHERE id = $1', [admin]));
      const short = await inWeb(() => access.get('SELECT id, username FROM sys_account_short($1)', [admin]));
      assert.deepEqual(short, { id: admin, username: name });
      await assert.rejects(
        inWeb(() => access.all('SELECT * FROM sys_account_list(NULL)')),
        /no administrator proven/,
      );
      const sid = `konto-fn-${process.pid}`;
      await db.run(
        `INSERT INTO user_sessions (sid, sess, expire)
       VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), $2, now() + interval '1 hour')`,
        [sid, JSON.stringify({ userId: admin })],
      );
      tt.after(() => db.run(`DELETE FROM user_sessions WHERE sess::jsonb->>'userId' = $1`, [String(admin)]));
      const listed = await asWebRequest({ session: { userId: admin }, sessionID: sid }, () =>
        inSystemContext('Test', () => access.all('SELECT id FROM sys_account_list($1)', [sid])),
      );
      assert.ok(
        listed.some((/** @type {{ id: number }} */ row) => row.id === admin),
        'the administrator sees the list',
      );
      const app = decodeURIComponent(new URL(process.env.TEST_DB_WEB_URL ?? '').username);
      const may = await db.get(
        `SELECT has_function_privilege($1, 'sys_account_short(integer)', 'EXECUTE') AS app,
              has_function_privilege($2, 'admin_proven(text)', 'EXECUTE') AS gate,
              has_function_privilege($2, 'account_of_secret(text)', 'EXECUTE') AS secret`,
        [app, WEB],
      );
      assert.deepEqual(may, { app: false, gate: false, secret: false });
    },
  );

  await t.test('an account also disappears from the copies without the web role reading them', async tt => {
    const uid = 987_001;
    await db.run('DROP SCHEMA IF EXISTS vor_migration_1 CASCADE');
    await db.run('CREATE SCHEMA vor_migration_1');
    tt.after(() => db.run('DROP SCHEMA IF EXISTS vor_migration_1 CASCADE'));
    await db.run('CREATE TABLE vor_migration_1.users (id integer, username text)');
    await db.run('CREATE TABLE vor_migration_1.sets (user_id integer, set_number text)');
    await db.run("INSERT INTO vor_migration_1.users VALUES ($1, 'kopie'), ($1 + 1, 'bleibt')", [uid]);
    await db.run("INSERT INTO vor_migration_1.sets VALUES ($1, '10001-1')", [uid]);
    await assert.rejects(
      inWeb(() => access.get('SELECT * FROM vor_migration_1.users')),
      /permission denied/,
    );
    const n = await inWeb(() => _req('db/migrate.js').removeAccountFromBackups(access, uid));
    assert.equal(n, 2);
    assert.deepEqual(
      (await db.all('SELECT id FROM vor_migration_1.users')).map(row => row.id),
      [uid + 1],
    );
  });

  await t.test('a request does not update the catalog itself, it enqueues the job', async () => {
    const uid = (
      await db.get(`INSERT INTO users (username, password_hash) VALUES ('systemweb-teile', 'x') RETURNING id`)
    ).id;
    await db.run(`DELETE FROM jobs WHERE type = 'catalog_followup'`);
    await db.run(`INSERT INTO parts_catalog_pending (number) VALUES ('3001')`);
    const { summaryFresh } = _req('src/parts/summary.js');
    // A request proves its account with its session (migration 0150): a real row, as the store writes it.
    const sid = `systemweb-teile-${process.pid}`;
    await db.run(
      `INSERT INTO user_sessions (sid, sess, expire)
       VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), $2, now() + interval '1 hour')`,
      [sid, JSON.stringify({ userId: uid })],
    );
    await asWebRequest({ session: { userId: uid }, sessionID: sid }, () => summaryFresh(uid));
    const open = async () => (await db.get('SELECT count(*)::int AS n FROM parts_catalog_pending')).n;
    assert.equal(await open(), 1, 'the request emptied the queue');
    assert.ok(await db.get(`SELECT 1 FROM jobs WHERE type = 'catalog_followup' AND status = 'pending'`));
    const followUp = sources
      .testServices()
      .jobQueue.registeredKinds()
      .find((/** @type {{ kind: string; }} */ a) => a.kind === 'catalog_followup');
    await inSystemContext('Test', () => followUp.run({}, {}));
    assert.equal(await open(), 0, 'the job empties it');
  });

  await t.test('the web process starts with the web system role and waits for the re-encryption', async tt => {
    await db.run(`DELETE FROM run_state WHERE key = 'altbestand_v2'`);
    const port = await freePort();
    const { PGSYSTEM_WEB_USER: _u, PGSYSTEM_WEB_PASSWORD: _p, ...withoutWeb } = process.env;
    const env = {
      ...withoutWeb,
      SESSION_SECRET: 'systemrolle-web-test-geheimnis-lang-genug-1234',
      PORT: String(port),
      TRUST_PROXY: 'false',
      ROLE: 'web',
      // The web runtime role, as in compose.yaml: without assert_account (migration 0150).
      DATABASE_URL: process.env.TEST_DB_WEB_URL,
      PGSYSTEM_USER: WEB,
      PGSYSTEM_PASSWORD: process.env.PGSYSTEM_WEB_PASSWORD,
    };
    const srv = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    let log = '';
    srv.stdout.on('data', d => {
      log += d;
    });
    srv.stderr.on('data', d => {
      log += d;
    });
    tt.after(async () => {
      srv.kill('SIGTERM');
      for (let i = 0; i < 40 && srv.exitCode === null && srv.signalCode === null; i++) await sleep(100);
      if (srv.exitCode === null && srv.signalCode === null) srv.kill('SIGKILL');
    });
    const ready = () =>
      fetch(`http://127.0.0.1:${port}/api/v2/health/ready`).then(
        r => r.status,
        () => /** @type {null} */ (null),
      );
    for (let i = 0; i < 80 && !/waiting until the jobs service/.test(log) && srv.exitCode === null; i++)
      await sleep(250);
    assert.match(log, /waiting until the jobs service/, log.slice(-1500));
    assert.equal(await ready(), null, 'without the marker the web process accepts no request');
    await db.run(`INSERT INTO run_state (key, value) VALUES ('altbestand_v2', 'Test')`);
    /** @type {number | null} */
    let status = null;
    for (let i = 0; i < 120 && status !== 200 && srv.exitCode === null; i++) {
      status = await ready();
      if (status !== 200) await sleep(250);
    }
    assert.equal(status, 200, log.slice(-1500));
    const login = await fetch(`http://127.0.0.1:${port}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'niemand-systemrolle-web', password: 'falsch-falsch-falsch' }),
    });
    assert.equal(login.status, 401, log.slice(-1500));
    assert.doesNotMatch(log, /permission denied/);
  });
});
