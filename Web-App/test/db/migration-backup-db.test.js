/**
 * Before open migrations: back up user data, migrate without a time limit.
 * @serial: puts a sample migration into dist/db/migrations, which every file starting
 * in parallel would see when migrating.
 *
 * A sample migration in dist/db/migrations aborts if
 * statement_timeout is not 0; the pool sets 30 s for every connection.
 *
 * Counter-checks (measured on 27.10.):
 *   A  `SET LOCAL statement_timeout = 0` removed → red: “open migration:
 *      first backed up, then applied without a time limit”
 *   B  the call of secureUserData removed in runMigrations → red:
 *      the same check (no backup)
 *   C  OFFSET of the cleanup query removed (delete all) → red: “the three
 *      most recent backups stay”
 *   D  (28.10.) the UNION over foreign keys on users removed → red:
 *      “open migration …” (account_links missing)
 *   E  (12.11.2026) in runMigrations again `SET LOCAL lock_timeout = 0` → red:
 *      “a held lock: deadline, retry, clear message” (timeout)
 *   F  (12.11.2026) in withLockPeriod() without retry (rethrow immediately)
 *      → red: the same check (one warning expected, none seen)
 *   G  (12.11.2026) in secureUserData again `lock_timeout = 0` → red:
 *      “the backup does not wait forever either” (timeout)
 *   H  (14.11.2026) the `ENABLE ROW LEVEL SECURITY` deleted in secureUserData
 *      → red: “open migration …” (copies without row protection: users, api_tokens, …)
 *   I  (06.12.2026) the cleanup query ordered by `nspname` again instead of the timestamp
 *      → red: “the three most recent backups stay …” (the old vor_migration_ copy stayed)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { DIST, testData } = require('../helpers/sources');
const db = testData();
const { runMigrations, secureUserData } = _req('db/migrate.js');
const NAME = `migsich_${process.pid}`,
  SECOND = `migsich2_${process.pid}`;
const PROBE = `9999-probe-${process.pid}.sql`;
// Within the 30-day deadline, so only the keep-three rule can remove it.
const OLD_PREFIX = `vor_migration_${new Date(Date.now() - 86_400_000).toISOString().replace(/\D/g, '').slice(0, 17)}`;

const backups = async () =>
  (
    await db.all(`SELECT nspname FROM pg_namespace WHERE nspname ~ '^(pre|vor)_migration_[0-9]+$' ORDER BY nspname`)
  ).map(r => r.nspname);

test('migrations: backup and time limit', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;
  const client = await db.pool.connect();
  await runMigrations(client);
  const prior = new Set(await backups());
  const probe = path.join(DIST, 'db/migrations', PROBE);

  await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, SECOND]]);
  /** @param {string} n */
  const create = async n =>
    (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
        [n],
      )
    ).id;
  const main = await create(NAME),
    kind = await create(SECOND);
  // A household link: the table has no column user_id, only foreign keys on users.
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [main, kind]);
  t.after(async () => {
    fs.rmSync(probe, { force: true });
    await db.run('DELETE FROM schema_migrations WHERE name = $1', [PROBE]).catch(() => {});
    await db.run(`DROP SCHEMA IF EXISTS ${OLD_PREFIX} CASCADE`).catch(() => {});
    for (const s of await backups()) if (!prior.has(s)) await db.run(`DROP SCHEMA ${s} CASCADE`).catch(() => {});
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, SECOND]]).catch(() => {});
    client.release();
    await db.pool.end().catch(() => {});
  });

  await t.test('without an open migration no backup', async () => {
    await runMigrations(client, { backup: true });
    assert.deepEqual(new Set(await backups()), prior);
  });

  await t.test('open migration: first backed up, then applied without a time limit', async () => {
    fs.writeFileSync(
      probe,
      `DO $$ BEGIN
      IF current_setting('statement_timeout') <> '0' THEN
        RAISE EXCEPTION 'statement_timeout ist %', current_setting('statement_timeout');
      END IF; END $$;`,
    );
    assert.notEqual(
      (await client.query('SHOW statement_timeout')).rows[0].statement_timeout,
      '0',
      'The connection has no timeout — then the probe checks nothing',
    );
    const applied = await runMigrations(client, { backup: true });
    assert.deepEqual(applied, [PROBE]);
    const fresh = (await backups()).filter(s => !prior.has(s));
    assert.equal(fresh.length, 1, 'no backup before the migration');
    assert.match(fresh[0], /^pre_migration_[0-9]{17}$/);
    const copy = await db.get(`SELECT username FROM ${fresh[0]}.users WHERE username = $1`, [NAME]);
    assert.ok(copy, 'The backup does not contain the accounts');
    const tables = (
      await db.all(`SELECT table_name FROM information_schema.tables WHERE table_schema = $1`, [fresh[0]])
    ).map(r => r.table_name);
    assert.ok(tables.includes('set_acquisitions'), `Tables with user_id are missing: ${tables.join(', ')}`);
    assert.ok(!tables.includes('set_catalog'), 'The catalogue does not belong in the backup');
    for (const n of ['account_links', 'account_link_invites', 'household_former_links', 'admin_log'])
      assert.ok(tables.includes(n), `${n} is missing in the backup`);
    assert.ok(
      await db.get(`SELECT 1 FROM ${fresh[0]}.account_links WHERE main_user_id = $1 AND sub_user_id = $2`, [
        main,
        kind,
      ]),
      'The household link is missing in the backup',
    );
    // The copy carries no policy: without RLS the runtime role would read hashes and tokens of all accounts.
    const open = await db.all(
      `SELECT relname FROM pg_class WHERE relnamespace = $1::regnamespace AND relkind = 'r' AND NOT relrowsecurity`,
      [fresh[0]],
    );
    assert.deepEqual(open, [], 'copies without row protection');
  });

  const SHORT = { deadlineMs: 200, attempts: 2 };
  const LOCK_PROBE = `9998-sperre-${process.pid}.sql`,
    TABLE_NAME = `migsperre_${process.pid}`;
  /** A second connection holds `table` exclusively until `free()` is called –
   * at the latest after 4 s, so that a version without a deadline turns red instead of hanging.
   * @param {string} table
   */
  const holdLock = async table => {
    const c2 = await db.pool.connect();
    await c2.query('BEGIN');
    await c2.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
    let open = true;
    const free = async () => {
      if (!open) return;
      open = false;
      clearTimeout(emergency);
      await c2.query('ROLLBACK');
      c2.release();
    };
    const emergency = setTimeout(free, 4000);
    return free;
  };
  /** Record console.warn as long as `f` runs. @param {() => Promise<unknown>} f */
  const withWarnings = async f => {
    const original = console.warn;
    /** @type {string[]} */
    const seen = [];
    console.warn = (/** @type {unknown[]} */ ...a) => seen.push(a.join(' '));
    try {
      return { ergebnis: await f().catch((/** @type {unknown} */ e) => e), seen };
    } finally {
      console.warn = original;
    }
  };

  await t.test('a held lock: deadline, retry, clear message', { timeout: 15_000 }, async () => {
    const file = path.join(DIST, 'db/migrations', LOCK_PROBE);
    await db.run(`CREATE TABLE IF NOT EXISTS ${TABLE_NAME} (x int)`);
    t.after(async () => {
      fs.rmSync(file, { force: true });
      await db.run('DELETE FROM schema_migrations WHERE name = $1', [LOCK_PROBE]).catch(() => {});
      await db.run(`DROP TABLE IF EXISTS ${TABLE_NAME}`).catch(() => {});
    });
    fs.writeFileSync(file, `SELECT count(*) FROM ${TABLE_NAME};`);
    const free = await holdLock(TABLE_NAME);
    const { ergebnis: outcome, seen } = await withWarnings(() => runMigrations(client, { lock: SHORT }));
    await free();
    assert.ok(outcome instanceof Error, `back without error: ${outcome}`);
    assert.match(
      outcome.message,
      new RegExp(`Migration ${LOCK_PROBE} failed: .*no lock after 0.2 s.*gave up after 2 attempts`),
    );
    assert.equal(seen.filter(w => w.includes('attempt 2/2')).length, 1, seen.join('\n'));
    assert.equal(await db.get('SELECT 1 FROM schema_migrations WHERE name = $1', [LOCK_PROBE]), undefined);
    assert.deepEqual(await runMigrations(client, { lock: SHORT }), [LOCK_PROBE], 'without a lock it runs through');
  });

  await t.test('the backup does not wait forever either', { timeout: 15_000 }, async () => {
    const free = await holdLock('users');
    const { ergebnis: outcome } = await withWarnings(() =>
      secureUserData(client, ['probe'], { deadlineMs: 200, attempts: 1 }),
    );
    await free();
    assert.ok(outcome instanceof Error, `back without error: ${outcome}`);
    assert.match(outcome.message, /Backup before the migrations failed: .*no lock after/);
  });

  // A copy from before the English prefix is older than every new one, although `vor_` sorts after `pre_`.
  await t.test('the three most recent backups stay, an old-prefix copy goes first', async () => {
    await db.run(`CREATE SCHEMA ${OLD_PREFIX}`);
    for (let i = 0; i < 4; i++) {
      await secureUserData(client, ['probe']);
      await new Promise(r => setTimeout(r, 5));
    }
    const left = await backups();
    assert.equal(left.length, 3);
    assert.ok(!left.includes(OLD_PREFIX), left.join(', '));
  });
});
