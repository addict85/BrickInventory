/**
 * Hardening of login and operation: new session ID on login,
 * login counters in the database (with fallback in memory), no token from
 * the address bar, clearing the price cache only as administrator, preview images in the
 * lists, and open event streams do not hold up shutdown.
 *
 * Counter-checks (measured 10.11.2026, each alone, reverted):
 *   A  in establishSession() `req.session.regenerate(…)` replaced by a
 *      direct call of the callback → red: “the session ID …”
 *      (no new cookie, the old ID stays)
 *   B  in countAttempt() first `throw 0` (only process memory counts) → red:
 *      “a second process sees the lock”
 *   C  in reserve() the catch branch replaced by `throw fehler` → red:
 *      “without a database the memory throttles”
 *   D  in /admin/cache-clear the admin guard replaced by `(_q, _s, n) => n()` →
 *      red: “only … clears the price cache” (200 instead of 403)
 *   E  in minifigs.js the tile with imgUrl(…, false) (bundle rebuilt)
 *      → red: “minifigures and finances request preview images”
 *   F  `closeAllSse()` deleted in shutdown() (server.ts) → red: “open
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
const { testServer, portOf } = require('../helpers/server');
const { adminWithFactor } = require('../helpers/admin');
const { openUi, switchTab, waitFor } = require('../helpers/ui');
const { until } = require('../helpers/time');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const db = testData();

const NAME = `haerte_${process.pid}`,
  PASS = 'Haerte-Passwort-1';
// The counter cases lock this name; the test account stays free for the token case.
const COUNTER = `${NAME}_zaehler`;
let uid = 0;

test('hardening against the database', { concurrency: 1, timeout: 120_000 }, async t => {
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
  uid = await create(NAME, false);
  const adminUser = await create(`${NAME}_v`, true);
  await adminWithFactor(_req, adminUser);
  t.after(async () => {
    await cleanUp().catch(() => {});
  });

  await t.test('the session ID changes on login', async () => {
    // Whoever slipped the victim an ID beforehand must not be logged in afterwards.
    const app = express();
    app.use(express.json());
    app.use(session({ secret: 'haerte-test-geheimnis-lang-genug', resave: false, saveUninitialized: false }));
    app.get(
      '/vorher',
      (/** @type {import('../helpers/server').TestRequest} */ req, /** @type {import('express').Response} */ res) => {
        req.session.visit = 1;
        res.json({});
      },
    );
    app.use('/api/v2/auth', require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
    const srv = app.listen(0);
    t.after(() => new Promise(r => srv.close(r)));
    const base = `http://127.0.0.1:${srv.address().port}`;
    /** @param {Response} r */
    const keks = r => (r.headers.get('set-cookie') || '').split(';')[0];
    const alt = keks(await fetch(`${base}/vorher`));
    assert.match(alt, /^connect\.sid=/, 'Precondition: a session before the sign-in');
    const login = await fetch(`${base}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: alt },
      body: JSON.stringify({ username: NAME, password: PASS, without_token: true }),
    });
    assert.equal(login.status, 200, await login.text());
    const fresh = keks(login);
    assert.match(fresh, /^connect\.sid=/, 'the sign-in sets no cookie');
    assert.notEqual(fresh, alt, 'the session ID from before the sign-in stays valid');
    /** @param {string} c */
    const me = async c => (await (await fetch(`${base}/api/v2/auth/me`, { headers: { cookie: c } })).json()).loggedIn;
    assert.equal(await me(fresh), true);
    assert.equal(await me(alt), false, 'the old ID is signed in');
  });

  await t.test('login counter: a second process sees the lock', async () => {
    const IP = '203.0.113.7';
    const a = _req('src/account/credentials/loginLimiter.js');
    assert.equal(await a.loginAllowed(IP, COUNTER), null, 'Precondition: free');
    for (let i = 0; i < a.MAX_ATTEMPTS; i++) await a.loginFailed(IP, COUNTER);
    // A freshly loaded module has empty memory, like a second worker process.
    const file = path.join(ROOT, 'dist', 'src', 'account', 'credentials', 'loginLimiter.js');
    delete require.cache[file];
    const b = require(file);
    assert.notEqual(a, b, 'Precondition: two module instances');
    const account = require('../helpers/sources').testArea('account');
    assert.equal((await b.loginAllowed(account, IP, COUNTER))?.code, 'too_many_failed_attempts');
  });

  await t.test('login counter: without a database the memory throttles', async () => {
    const IP = '203.0.113.8';
    const l = _req('src/account/credentials/loginLimiter.js');
    const warn = console.warn;
    console.warn = () => {};
    await db.run('ALTER TABLE rate_limit_attempts RENAME TO rate_limit_attempts_weg');
    try {
      assert.equal(await l.loginAllowed(IP, COUNTER), null, 'a database error locks the sign-in');
      for (let i = 0; i < l.MAX_ATTEMPTS; i++) await l.loginFailed(IP, COUNTER);
      assert.equal(
        (await l.loginAllowed(IP, COUNTER))?.code,
        'too_many_failed_attempts',
        'no brake without a database',
      );
    } finally {
      await db.run('ALTER TABLE rate_limit_attempts_weg RENAME TO rate_limit_attempts');
      console.warn = warn;
    }
  });

  await t.test('a token only counts in the header, not in the address bar', async () => {
    const { base } = testServer(_req, { session: {}, t });
    const login = await fetch(`${base}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: NAME, password: PASS }),
    });
    const { token } = await login.json();
    assert.ok(token, 'Precondition: a token');
    assert.equal((await fetch(`${base}/api/v2/stats`, { headers: { authorization: `Bearer ${token}` } })).status, 200);
    assert.equal((await fetch(`${base}/api/v2/stats?token=${token}`)).status, 401);
    assert.equal((await fetch(`${base}/api/v2/stats?access_token=${token}`)).status, 401);
  });

  await t.test('only an admin clears the price cache', async () => {
    // Otherwise the installation's BrickLink quota could be burned from outside.
    const SN = `haerte-${process.pid}-1`;
    await db.run(`INSERT INTO price_cache (set_number, condition, currency_code, avg_price) VALUES ($1,'N','EUR',1)`, [
      SN,
    ]);
    /** @param {number} id @param {number} admin */
    const clear = async (id, admin) => {
      const { base } = testServer(_req, { session: { userId: id, isAdmin: !!admin }, t });
      return (
        await fetch(`${base}/api/v2/admin/cache-clear`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).status;
    };
    const found = async () => !!(await db.get('SELECT 1 FROM price_cache WHERE set_number = $1', [SN]));
    assert.equal(await clear(uid, 0), 403);
    assert.equal(await found(), true, 'an ordinary account cleared the cache');
    assert.equal(await clear(adminUser, 1), 200);
    assert.equal(await found(), false);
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
    const run = stream.body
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

test('minifigures and finances request preview images', async () => {
  // Full resolution at a display size of 36–100 px made the tiles visibly trickle in.
  const IMAGE = 'https://cdn.rebrickable.com/media/sets/fig-000123.jpg';
  const { w, d } = await openUi({
    '/v2/minifigs': {
      success: true,
      total: 1,
      figs: [{ fig_number: 'fig-000123', fig_name: 'Chewbacca', source: 'set', total_quantity: 1, image_url: IMAGE }],
    },
    '/v2/finance/valuation': {
      success: true,
      currency: 'EUR',
      condition: 'N',
      value_total: 1,
      foreign_currency_purchases: 0,
      totals: { min: '0', avg: '1', max: '0', qty_avg: '1' },
      sets: [
        {
          set_number: '10294-1',
          name: 'Titanic',
          quantity: 1,
          avg_price: 1,
          value_total: 1,
          from_cache: true,
          is_fallback: false,
          no_price: false,
          mixed: false,
          image_url: 'https://cdn.rebrickable.com/media/sets/10294-1.jpg',
          acquisitions: [],
        },
      ],
    },
  });
  try {
    await switchTab(w, 'minifigs');
    assert.ok(await waitFor(() => d.querySelector('#figs-list img')), 'no minifig tile');
    assert.match(d.querySelector('#figs-list img').getAttribute('src'), /^\/api\/v2\/img-proxy\?.*&thumb=1/);
    await switchTab(w, 'finance');
    assert.ok(await waitFor(() => d.querySelector('#fin-tbl .fin-image img')), 'no image in the finance table');
    assert.match(d.querySelector('#fin-tbl .fin-image img').getAttribute('src'), /^\/api\/v2\/img-proxy\?.*&thumb=1/);
  } finally {
    w.close();
  }
});

// ── Structure: bans across all callers of the web app ───────────────────────
