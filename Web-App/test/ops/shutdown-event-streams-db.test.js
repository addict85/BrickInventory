/**
 * Open event streams do not hold up shutdown: the server ends them and exits before its deadline.
 *
 * Counter-checks (measured 10.11.2026, each alone, reverted):
 *   A  `closeAllSse()` deleted in shutdown() (server.ts) → red: “open
 *      event streams …” (end only after the deadline of 8 s)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { portOf } = require('../helpers/server');
const { adminWithFactor } = require('../helpers/admin');
const { until } = require('../helpers/time');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const db = testData();

const NAME = `haerte_${process.pid}`,
  PASS = 'Haerte-Passwort-1';

test('shutdown with open event streams', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const cleanUp = async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, `${NAME}_v`]]);
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', ['%203.0.113.%']);
  };
  await cleanUp();
  /** @param {string} n @param {boolean} admin */
  const create = async (n, admin) =>
    (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified, is_admin) VALUES ($1,$2,true,true,$3) RETURNING id`,
        [n, bcrypt.hashSync(PASS, 4), admin],
      )
    ).id;
  await create(NAME, false);
  const adminUser = await create(`${NAME}_v`, true);
  await adminWithFactor(_req, adminUser);
  t.after(async () => {
    await cleanUp().catch(() => {});
  });

  await t.test('open event streams do not hold up shutdown', async () => {
    const port = await new Promise(r => {
      const s = net.createServer().listen(0, () => {
        const p = portOf(s);
        s.close(() => r(p));
      });
    });
    const srv = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        DATABASE_URL: URL_DB,
        SESSION_SECRET: 'haerte-test-geheimnis-lang-genug-1234',
        PORT: String(port),
        ROLE: 'web',
        NODE_ENV: 'production',
        DB_SUPERUSER_ALLOWED: '1',
        PROTECTION_OFF_CONFIRMED: 'DB_SUPERUSER_ALLOWED,COOKIE_SECURE,REQUIRE_SECOND_FACTOR',
        APP_BASE_URL_MISSING_OK: '1',
        COOKIE_SECURE: '0',
        // Production asks every account for a second factor by default; this case is about shutdown.
        REQUIRE_SECOND_FACTOR: 'admins',
      },
    });
    let log = '';
    srv.stdout.on('data', d => {
      log += d;
    });
    srv.stderr.on('data', d => {
      log += d;
    });
    const end = new Promise(r => srv.on('exit', code => r(code)));
    t.after(() => {
      if (srv.exitCode === null) srv.kill('SIGKILL');
    });
    const basis = `http://127.0.0.1:${port}`;
    assert.ok(
      await until(
        async () => (await fetch(`${basis}/api/v2/health/live`).catch(() => /** @type {null} */ (null)))?.ok,
        60_000,
      ),
      log,
    );
    const login = await fetch(`${basis}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: NAME, password: PASS, without_token: true }),
    });
    assert.equal(login.status, 200, `${await login.clone().text()}\n${log}`);
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    const stream = await fetch(`${basis}/api/v2/sets/import/csv/stream`, { headers: { cookie } });
    assert.equal(stream.status, 200, log);
    assert.match(stream.headers.get('content-type') || '', /text\/event-stream/);
    const run = /** @type {ReadableStream<Uint8Array>} */ (stream.body)
      .getReader()
      .read()
      .catch(() => /** @type {null} */ (null));
    const start = Date.now();
    srv.kill('SIGTERM');
    const code = await end;
    await run;
    assert.equal(code, 0, log);
    assert.ok(Date.now() - start < 5000, `Herunterfahren dauerte ${Date.now() - start} ms:\n${log.slice(-800)}`);
    assert.match(log, /open event streams ended/);
  });
  await db.pool.end().catch(() => {});
});
