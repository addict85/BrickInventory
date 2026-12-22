/**
 * Signing in issues a new session ID: whoever planted an ID beforehand is not signed in afterwards.
 *
 * Counter-checks (measured 10.11.2026, each alone, reverted):
 *   A  in establishSession() `req.session.regenerate(…)` replaced by a
 *      direct call of the callback → red: “the session ID …”
 *      (no new cookie, the old ID stays)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { adminWithFactor } = require('../helpers/admin');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const db = testData();

const NAME = `haerte_${process.pid}`,
  PASS = 'Haerte-Passwort-1';

test('session ID on login', { concurrency: 1, timeout: 120_000 }, async t => {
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
  await db.pool.end().catch(() => {});
});
