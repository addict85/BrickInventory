/**
 * „Nur Passkey“ (users.passkey_only): while the account has a passkey, neither the password nor a code
 * opens it or proves a step-up; the refusal is an active factor's, so it reveals neither the setting nor
 * the password. Switching takes the step-up both ways and needs a passkey to switch on. Real routes, a
 * real database and a P-256 authenticator from test/helpers/webauthn.js.
 *
 * Counter-checks (17.12.2026, each on its own):
 *   A  checkCredentials() without passkeyOnly in factorOn → red: “the password alone …” (200)
 *   B  checkSecondFactor() accepts a code with passkey-only → red: “… a valid TOTP code does not either” (200)
 *   C  checkStepUp() without the passkey-only branch → red: “the password proves no step …” (200)
 *   D  setPasskeyOnly() without the passkey check → red: “switching on needs a passkey” (200)
 *   E  passkeyOnlyActive() without hasPasskeys() → red: “without a passkey the password applies again”
 *   F  PUT /passkey-only without requireStepUp → red: “switching takes the step-up” (200 without proof)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { environment, testData, buildAndRequire, routerFrom, testServices } = require('../helpers/sources');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung', APP_BASE_URL: 'https://lego.test' });

const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const { FunctionSessionStore } = require('../helpers/sources').buildAndRequire()(
  'src/account/session/functionStore.js',
);
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const { authenticator } = require('../helpers/webauthn');

const PASS = 'nurPasskey-Passwort1';

test('passkey only', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const P = process.pid;
  const NAME = `pko_${P}`,
    NOBODY = `pko_niemand_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, $2, true, true) RETURNING id`,
      [NAME, await bcrypt.hash(PASS, 4)],
    )
  ).id;

  const app = express();
  app.use(express.json());
  app.use(
    session({
      store: _req('src/account/session/sessionStore.js').hashSessionIds(
        new FunctionSessionStore(db.pool, 86400),
      ),
      secret: process.env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
    }),
  );
  app.use('/api/v2', _req('src/account/http/inbox.js').guardFor(testServices()).loginAtInbox);
  app.use('/api/v2/auth', routerFrom(_req, 'routes/auth.js'));
  app.use(_req('src/http/httpResponse.js').errorResponse(_req('src/infra/config.js').config()));
  const srv = app.listen(0);
  const base = `http://localhost:${srv.address().port}/api/v2/auth`;
  t.after(async () => {
    await new Promise(r => srv.close(r));
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', [`%konto:${uid}%`]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  /** @param {string} method @param {string} route @param {object} [body] @param {string} [cookie] */
  const call = async (method, route, body, cookie) => {
    const r = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: r.status,
      cookie: r.headers.get('set-cookie')?.split(';')[0],
      body: /** @type {any} */ (await r.json()),
    };
  };
  const login = (/** @type {object} */ extra = {}) =>
    call('POST', '/login', { username: NAME, password: PASS, without_token: true, ...extra });
  const options = async () =>
    (await call('POST', '/passkey/login/options', { purpose: 'second_factor' })).body.options.challenge;
  const key = authenticator('lego.test', 'https://lego.test');
  const cookie = (await login()).cookie;

  await t.test('switching on needs a passkey', async () => {
    const r = await call('PUT', '/passkey-only', { enabled: true, password: PASS }, cookie);
    assert.deepEqual([r.status, r.body.code], [409, 'passkey_only_needs_passkey']);
  });

  await t.test('switching takes the step-up', async () => {
    const o = await call('POST', '/passkey/register/options', { password: PASS }, cookie);
    assert.equal(o.status, 200, JSON.stringify(o.body));
    const reg = await call('POST', '/passkey/register', { response: key.register(o.body.options.challenge) }, cookie);
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    const bare = await call('PUT', '/passkey-only', { enabled: true }, cookie);
    assert.equal(bare.body.code, 'current_password_required', JSON.stringify(bare.body));
    const on = await call('PUT', '/passkey-only', { enabled: true, password: PASS }, cookie);
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.deepEqual([on.body.passkey_only, on.body.passkey_only_active], [true, true]);
    const list = await call('GET', '/passkeys', undefined, cookie);
    assert.deepEqual([list.body.passkey_only, list.body.passkey_only_active], [true, true]);
  });

  await t.test('the password alone answers like an unknown name, a code does not open it either', async () => {
    const own = await login();
    const unknown = await call('POST', '/login', { username: NOBODY, password: PASS, without_token: true });
    assert.equal(own.status, 401);
    assert.deepEqual(own.body, unknown.body, 'the refusal reveals the setting');
    assert.equal(own.body.code, 'second_factor_required');
    assert.equal((await login({ code: '123456' })).body.code, 'credentials_or_code_invalid');
  });

  await t.test('… a valid TOTP code does not either; the passkey does', async () => {
    const secret = await zf.beginSetup(uid);
    await zf.confirmSetup(uid, zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now())));
    await db.run('UPDATE second_factor SET last_step = 0 WHERE user_id = $1', [uid]);
    const code = zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now()));
    assert.equal((await login({ code })).status, 401, 'a code opened a passkey-only account');
    await db.run('DELETE FROM second_factor WHERE user_id = $1', [uid]);
    const ok = await login({ passkey: key.signIn(await options()) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });

  await t.test('the password proves no step, the passkey does', async () => {
    const r = await call('PUT', '/passkey-only', { enabled: false, password: PASS }, cookie);
    assert.deepEqual([r.status, r.body.code, r.body.passkey], [400, 'passkey_required', true]);
    const off = await call('PUT', '/passkey-only', { enabled: false, passkey: key.signIn(await options()) }, cookie);
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.deepEqual([off.body.passkey_only, off.body.passkey_only_active], [false, false]);
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', [`%konto:${uid}%`]);
    assert.equal((await login()).status, 200, 'switched off, the password applies again');
  });

  await t.test('without a passkey the password applies again', async () => {
    await db.run('UPDATE users SET passkey_only = true WHERE id = $1', [uid]);
    await db.run('DELETE FROM passkeys WHERE user_id = $1', [uid]);
    assert.equal((await login()).status, 200);
  });
});
