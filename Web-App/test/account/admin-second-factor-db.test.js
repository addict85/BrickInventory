/**
 * Administrator rights require a second factor: an administrator without TOTP and
 * without passkey only gets as far as setting it up after login (403
 * second_factor_mandatory), login and /auth/me tell the UI.
 * An ordinary account and an app token (scope `app`) of an administrator are …
 *
 * Counter-checks (measured on 04.11.2026, one change each, reverted afterwards):
 *   A  in loginAtInbox the check secondFactorRequired deleted → red:
 *      “without a second factor only its setup”, “… app token …” (the full
 *      token gets through) and “a passkey suffices”
 *   B  /zweiter-faktor/einrichten deleted from TO_SETUP → red:
 *      “… the setup works, afterwards everything”
 *   C  secondFactorRequired() also counts passkeys (hasPasskeys()) → red: “a passkey alone is not enough”
 *   D  in signedInResponses `secondFactorRequired` always false → red:
 *      “login and /auth/me name the obligation”
 * REQUIRE_SECOND_FACTOR=all (17.12.2026, each on its own):
 *   E  openFactorRequired() ignores requireSecondFactor → red: “REQUIRE_SECOND_FACTOR=all: an ordinary
 *      account …” (200 instead of 403)
 *   F  passkey-only not counted there → red: the same test (the passkey-only account gets 403)
 *
 * REQUIRE_DB=1.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData, environment } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const { portOf } = require('../helpers/server');
const PASS = 'Verwalter-Passwort-1';

/** Like server.ts: entrance before the routes; the session is fixed.
 * @param {import('node:test').TestContext} t
 * @param {{ userId?: number, username?: string, isAdmin?: boolean }} session
 * @param {string} [token]
 */
function server(t, session, token) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    /** @type {any} */ (req).session = Object.assign(session, {
      save: (/** @type {(() => void) | undefined} */ cb) => cb?.(),
      regenerate: (/** @type {(() => void) | undefined} */ cb) => cb?.(),
      destroy: (/** @type {(() => void) | undefined} */ cb) => cb?.(),
    });
    next();
  });
  app.use(
    '/api/v2',
    _req('src/account/http/inbox.js').guardFor(require('../helpers/sources').testServices()).loginAtInbox,
  );
  app.use('/api/v2', require('../helpers/sources').routerFrom(_req, 'routes/api/index.js'));
  app.use('/api/v2/auth', require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  // Like startup/app.ts: an error path behind everything, also behind the entrance.
  app.use(_req('src/http/httpResponse.js').errorResponse(_req('src/infra/config.js').config()));
  const srv = app.listen(0);
  t.after(() => new Promise(r => srv.close(r)));
  const base = `http://localhost:${portOf(srv)}/api/v2`;
  /** @param {string} method @param {string} route @param {unknown} [body] */
  return async (method, route, body) => {
    const r = await fetch(base + route, {
      method: method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
}

test('second factor for admins', { concurrency: 1 }, async t => {
  try {
    await db.initSchema();
  } catch (e) {
    noDb(t, e);
    return;
  }
  {
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  }
  const P = process.pid,
    NAMES = [`zfp_chef_${P}`, `zfp_nutzer_${P}`, `zfp_pk_${P}`];
  await db.run('DELETE FROM users WHERE username = ANY($1)', [NAMES]);
  /** @param {string} name @param {boolean} admin */
  const account = async (name, admin) =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
    VALUES ($1, $2, $3, $4, true, true) RETURNING id`,
        [name, `${name}@example.org`, await bcrypt.hash(PASS, 4), admin],
      )
    ).id;
  const chef = await account(NAMES[0], true),
    user = await account(NAMES[1], false),
    withPk = await account(NAMES[2], true);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [NAMES]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const asChief = server(t, { userId: chef, username: NAMES[0], isAdmin: true });

  await t.test('login and /auth/me name the obligation', async () => {
    const anonym = server(t, {});
    const browser = await anonym('POST', '/auth/login', { username: NAMES[0], password: PASS, without_token: true });
    assert.equal(browser.status, 200, JSON.stringify(browser.body));
    assert.equal(browser.body.user.secondFactorRequired, true);
    const app = await anonym('POST', '/auth/login', { username: NAMES[0], password: PASS });
    assert.equal(app.body.user.secondFactorRequired, false, 'an app token carries no admin rights');
    // A bare password mints no full scope (full-scope-token-db): the same as `app`.
    const full = await anonym('POST', '/auth/login', { username: NAMES[0], password: PASS, scope: 'voll' });
    assert.deepEqual([full.body.token_info?.scope, full.body.user.secondFactorRequired], ['app', false]);
    assert.equal((await asChief('GET', '/auth/me')).body.user.secondFactorRequired, true);
  });

  await t.test('without a second factor only its setup', async () => {
    const r = await asChief('GET', '/settings');
    assert.deepEqual([r.status, r.body.code], [403, 'second_factor_mandatory']);
    assert.equal((await asChief('GET', '/auth/users')).status, 403);
    assert.equal((await asChief('GET', '/auth/second-factor')).status, 200);
  });

  await t.test('an ordinary account and an app token are not affected', async () => {
    assert.equal(
      (await server(t, { userId: user, username: NAMES[1], isAdmin: false })('GET', '/settings')).status,
      200,
    );
    const { createToken } = _req('src/account/deviceAuth/deviceToken.js');
    const app = server(t, {}, await createToken(chef, 'app', false, null, { scope: 'app' }));
    assert.equal((await app('GET', '/settings')).status, 200);
    const full = server(t, {}, await createToken(chef, 'voll', false, null, { scope: 'voll' }));
    assert.equal((await full('GET', '/settings')).status, 403);
  });

  await t.test('… the setup works, afterwards everything', async () => {
    const e = await asChief('POST', '/auth/second-factor/setup', { password: PASS });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    const code = zf.hotp(zf.fromBase32(e.body.secret), zf.timeStep(Date.now()));
    const b = await asChief('POST', '/auth/second-factor/confirm', { code });
    assert.equal(b.status, 200, JSON.stringify(b.body));
    assert.equal((await asChief('GET', '/settings')).status, 200);
    assert.equal((await asChief('GET', '/auth/me')).body.user.secondFactorRequired, false);
  });

  await t.test('a passkey alone is not enough', async () => {
    const pk = server(t, { userId: withPk, username: NAMES[2], isAdmin: true });
    await db.run(`INSERT INTO passkeys (user_id, credential_id, public_key) VALUES ($1, $2, '\\x00')`, [
      withPk,
      `pk-${P}`,
    ]);
    assert.equal((await pk('GET', '/settings')).status, 403);
  });

  await t.test('REQUIRE_SECOND_FACTOR=all: an ordinary account only gets the setup, passkey-only counts', async t2 => {
    environment({ REQUIRE_SECOND_FACTOR: 'all' });
    t2.after(() => environment({ REQUIRE_SECOND_FACTOR: undefined }));
    const ordinary = server(t, { userId: user, username: NAMES[1], isAdmin: false });
    const r = await ordinary('GET', '/settings');
    assert.deepEqual([r.status, r.body.code], [403, 'second_factor_mandatory']);
    assert.equal((await ordinary('GET', '/auth/me')).body.user.secondFactorRequired, true);
    assert.equal((await ordinary('GET', '/auth/second-factor')).status, 200, 'the setup stays open');
    await db.run(`INSERT INTO passkeys (user_id, credential_id, public_key) VALUES ($1, $2, '\\x00')`, [
      user,
      `pk-user-${P}`,
    ]);
    assert.equal((await ordinary('GET', '/settings')).status, 403, 'a passkey without passkey-only is not enough');
    await db.run('UPDATE users SET passkey_only = true WHERE id = $1', [user]);
    assert.equal((await ordinary('GET', '/settings')).status, 200, 'passkey-only with a passkey counts');
    environment({ REQUIRE_SECOND_FACTOR: 'admins' });
    await db.run('UPDATE users SET passkey_only = false WHERE id = $1', [user]);
    assert.equal((await ordinary('GET', '/settings')).status, 200, 'admins: ordinary accounts are free');
  });
});
