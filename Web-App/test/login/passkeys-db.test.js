/**
 * Passkeys (WebAuthn): registering, logging in without password and as second
 * factor — with a P-256 key generated in Node that signs the attestation
 * „none“ and every assertion itself. Checked via the real
 * routes against a real database.
 *
 * Counter-checks (measured on 30.10.2026):
 *   A  in consumeChallenge() the DELETE … RETURNING replaced by a SELECT
 *      (challenge valid several times) → red: “a response only applies once …”
 *      (with the passkey without a counter the repetition went through)
 *   B  in verifyAuthentication() additionally 'https://boese.test' allowed as origin
 *      → red: “a foreign origin is rejected”
 *   C  requireUserVerification set to false when logging in without password → red:
 *      “without password user verification is needed”
 *   D  in checkCredentials() the binding to the account left out (uid null)
 *      → red: “passkey as second factor …” (Bert's passkey opened Anna's account)
 *   E  stored counter ignored (counter: 0, UPDATE without counter condition)
 *      → red: “… and an old counter does not”
 *   F  (31.10.2026) in verifyAuthentication() `...androidOrigins()` deleted from
 *      expectedOrigin → red: “the registered app logs in …”
 *   G  (31.10.2026) in /passkey/anmelden `mit_token` ignored (always false) →
 *      red: “the registered app logs in …” (no token)
 * Counter-checks (measured 01.11.2026):
 *   H  (30.11.2026) /passkey/register/options drops the step-up proof → red:
 *      “with a second factor a new passkey needs the code” (200 without a code)
 *   I  setPasswordBack() without deleteAllForAccount() → red: “resetting via mail …”
 *   J  hintInBackground() removed in /reset-password → red: “Passkeys”
 *   K  passkeys_widerrufen ignored → red: “a password change revokes passkeys only on request”
 *   L  (11.11.2026) in storeChallenge() the count condition deleted → red:
 *      “passkey as second factor instead of the TOTP code, only for the own account” (200 instead of 503)
 *   U  (01.12.2026) DELETE /passkeys/:id without proof when no factor is active → red:
 *      “deleting needs the password”
 * Counter-checks (measured 15.11.2026, each on its own; login options now signed instead of stored):
 *   M  in signedDeadline() the comparison of the signature deleted → red: “an invented …”
 *   N  in signedDeadline() the purpose not checked → red: “an invented …” (second factor 200)
 *   O  in verifyAuthentication() markConsumed() skipped → red: “a response only applies once …”
 *   P  in storeChallenge() without `WHERE zweck = $3` → red: “login options store nothing …”
 *      (registering 503 with full login pots)
 *   Q  authenticationOptions() additionally with rememberChallenge() → red among others “login options store
 *      nothing …” (rows created) and every login (the note hits the stored row)
 * Counter-checks (measured 29.11.2026, user verification always required):
 *   R  verifyRegistration() with requireUserVerification: false → red: “every option set asks
 *      for user verification …” (200 instead of 400 for an attestation without UV flag; the later
 *      tests that count Bert's passkeys follow)
 *   S  verifyAuthentication() with requireUserVerification: purpose === 'login' → red: “passkey
 *      as second factor …” (a second-factor assertion without UV flag 200 instead of 401)
 *   T  registration options back to userVerification 'preferred' → red: “every option set …”
 *
 * Counter-checks (measured 14.12.2026, app registers passkeys):
 *   V  /passkey/register/options without requireStepUp → red: “the registered app adds a passkey …”
 *      (200 without a password)
 *   W  verifyRegistration() back to the web origin only → red: “the registered app adds a passkey …”
 *      (400 for the enrolled app)
 *   X  the old `perSession` check back in /passkey/register/options → red there (403 session_only)
 *
 * Prerequisite: test DB (contents are touched!) via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const { environment, testData } = require('../helpers/sources');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung' });
environment({ APP_BASE_URL: 'https://lego.test' });

const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const { FunctionSessionStore } = require('../helpers/sources').buildAndRequire()(
  'src/account/session/functionStore.js',
);
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const { authenticator: webauthnAuthenticator } = require('../helpers/webauthn');

const PASS = 'richtigesPasswort1';
const ORIGIN = 'https://lego.test',
  RP = 'lego.test';
/** @param {Buffer} b */
const b64u = b => Buffer.from(b).toString('base64url');

const authenticator = () => webauthnAuthenticator(RP, ORIGIN);

test('Passkeys', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  const hash = await bcrypt.hash(PASS, 4);
  /** @type {Record<string, number>} */
  const ids = {};
  for (const n of ['pk_anna', 'pk_bert']) {
    await db.run('DELETE FROM users WHERE username = $1', [n]);
    await db.run(
      'INSERT INTO users (username,password_hash,is_admin,is_active,email_verified) VALUES ($1,$2,false,true,true)',
      [n, hash],
    );
    ids[n] = (await db.get('SELECT id FROM users WHERE username=$1', [n])).id;
  }

  const app = express();
  app.use(express.json());
  app.use(
    session({
      store: _req('src/account/session/sessionStore.js').hashSessionIds(new FunctionSessionStore(db.pool, 86400)),
      secret: process.env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
    }),
  );
  app.use(
    '/api/v2',
    _req('src/account/http/inbox.js').guardFor(require('../helpers/sources').testServices()).loginAtInbox,
  );
  app.use('/api/v2/auth', require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  app.use('/api/v2/auth', require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  const srv = app.listen(0);
  const basis = `http://localhost:${srv.address().port}/api/v2/auth`;
  t.after(async () => {
    await new Promise(r => srv.close(r));
    await db.run("DELETE FROM users WHERE username IN ('pk_anna', 'pk_bert')");
    await db.pool.end();
  });

  /** @param {string} route @param {unknown} [body] @param {string} [cookie] */
  const callFn = async (route, body, cookie, headers = {}) => {
    const r = await fetch(basis + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: r.status,
      cookie: r.headers.get('set-cookie')?.split(';')[0],
      body: await r.json().catch(() => /** @type {null} */ (null)),
    };
  };
  /** @param {string} name */
  const sess = async name => (await callFn('/login', { username: name, password: PASS, without_token: true })).cookie;
  /** @param {string} name @param {ReturnType<typeof authenticator>} key */
  const register = async (name, key) => {
    const c = await sess(name);
    const o = await callFn('/passkey/register/options', { password: PASS }, c);
    assert.equal(o.status, 200, JSON.stringify(o.body));
    assert.equal(o.body.options.rp.id, RP);
    const r = await callFn(
      '/passkey/register',
      { response: key.register(o.body.options.challenge), name: 'Laptop' },
      c,
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return c;
  };
  /** @param {string} [purpose] */
  const options = async purpose => (await callFn('/passkey/login/options', { purpose })).body.options.challenge;

  const anna = authenticator(),
    bert = authenticator(),
    withoutCounter = authenticator();
  /** @type {unknown[]} */
  let annaCodes = [];

  await t.test('register and log in without password', async () => {
    const c = await register('pk_anna', anna);
    const list = await callFn('/passkeys', undefined, c);
    assert.equal(list.body.passkeys.length, 1);
    assert.equal(list.body.passkeys[0].name, 'Laptop');

    const a = await callFn('/passkey/login', { response: anna.signIn(await options()) });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.user.id, ids.pk_anna);
    const me = await callFn('/me', undefined, a.cookie);
    assert.equal(me.body.user.id, ids.pk_anna, 'The login creates a session');
  });

  await t.test('a response only applies once, and an old counter does not', async () => {
    const response = anna.signIn(await options());
    assert.equal((await callFn('/passkey/login', { response })).status, 200);
    assert.equal((await callFn('/passkey/login', { response })).status, 401, 'repeated response');
    // New challenge, but the counter value from just now: a cloned authenticator.
    const state = Number(
      (await db.get('SELECT sign_count FROM passkeys WHERE user_id = $1', [ids.pk_anna])).sign_count,
    );
    assert.ok(state > 0);
    const clone = anna.signIn(await options(), { counter: state });
    assert.equal((await callFn('/passkey/login', { response: clone })).status, 401, 'counter did not increase');

    // Many passkeys do not count at all (always 0): then the challenge alone protects.
    await register('pk_bert', withoutCounter);
    const null1 = withoutCounter.signIn(await options(), { counter: 0 });
    assert.equal((await callFn('/passkey/login', { response: null1 })).status, 200);
    assert.equal((await callFn('/passkey/login', { response: null1 })).status, 401, 'challenge valid only once');
  });

  await t.test('a foreign origin is rejected', async () => {
    const foreign = anna.signIn(await options(), { origin: 'https://boese.test' });
    assert.equal((await callFn('/passkey/login', { response: foreign })).status, 401);
    const c = await sess('pk_bert');
    const o = await callFn('/passkey/register/options', { password: PASS }, c);
    const r = await callFn(
      '/passkey/register',
      { response: authenticator().register(o.body.options.challenge, 'https://boese.test') },
      c,
    );
    assert.equal(r.status, 400);
  });

  await t.test('without password user verification is needed', async () => {
    const withoutUv = anna.signIn(await options(), { uv: false });
    assert.equal((await callFn('/passkey/login', { response: withoutUv })).status, 401);
  });

  await t.test('every option set asks for user verification, and registering without it fails', async () => {
    const login = await callFn('/passkey/login/options', { purpose: 'login' });
    const second = await callFn('/passkey/login/options', { purpose: 'second_factor' });
    assert.equal(login.body.options.userVerification, 'required');
    assert.equal(second.body.options.userVerification, 'required');
    const c = await sess('pk_bert');
    const o = await callFn('/passkey/register/options', { password: PASS }, c);
    assert.equal(o.body.options.authenticatorSelection.userVerification, 'required');
    const before = await db.get('SELECT count(*)::int AS n FROM passkeys WHERE user_id = $1', [ids.pk_bert]);
    const r = await callFn(
      '/passkey/register',
      { response: authenticator().register(o.body.options.challenge, ORIGIN, false), name: 'Kein UV' },
      c,
    );
    assert.equal(r.status, 400, 'an attestation without UV flag is rejected');
    const after = await db.get('SELECT count(*)::int AS n FROM passkeys WHERE user_id = $1', [ids.pk_bert]);
    assert.equal(after.n, before.n, 'no passkey row was stored');
  });

  await t.test('passkey as second factor instead of the TOTP code, only for the own account', async () => {
    const secret = await zf.beginSetup(ids.pk_anna);
    annaCodes = await zf.confirmSetup(ids.pk_anna, zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now())));
    await register('pk_bert', bert);

    const without = await callFn('/login', { username: 'pk_anna', password: PASS, without_token: true });
    assert.equal(without.status, 401);
    assert.equal(without.body.second_factor, true);
    assert.equal(without.body.passkey, true, 'The client learns that a passkey works');

    const foreign = await callFn('/login', {
      username: 'pk_anna',
      password: PASS,
      without_token: true,
      passkey: bert.signIn(await options('second_factor')),
    });
    assert.equal(foreign.status, 401, "Another account's passkey opens nothing");

    const withoutUv = await callFn('/login', {
      username: 'pk_anna',
      password: PASS,
      without_token: true,
      passkey: anna.signIn(await options('second_factor'), { uv: false }),
    });
    assert.equal(withoutUv.status, 401, 'as second factor, too, a touch without verification is not enough');

    const ok = await callFn('/login', {
      username: 'pk_anna',
      password: PASS,
      without_token: true,
      passkey: anna.signIn(await options('second_factor')),
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });

  const APP_HASH = crypto.createHash('sha256').update('app-zertifikat').digest();
  /** @param {Buffer} h */
  const appOrigin = h => `android:apk-key-hash:${b64u(h)}`;

  await t.test('the registered app logs in and gets a token', async tt => {
    environment({ PASSKEY_ANDROID_CERTIFICATES: APP_HASH.toString('hex').match(/../g).join(':') });
    tt.after(() => {
      environment({ PASSKEY_ANDROID_CERTIFICATES: undefined });
    });
    const a = await callFn('/passkey/login', {
      response: anna.signIn(await options(), { origin: appOrigin(APP_HASH) }),
      with_token: true,
      scope: 'app',
      label: 'Pixel',
    });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.match(a.body.token, /^[0-9a-f]{64}$/);
    assert.equal(a.body.token_info.scope, 'app');
    const me = await fetch(`${basis}/me`, { headers: { authorization: `Bearer ${a.body.token}` } });
    assert.equal((await me.json()).user.id, ids.pk_anna, "The token belongs to the passkey's account");

    const without = await callFn('/passkey/login', { response: anna.signIn(await options()) });
    assert.equal(without.status, 200);
    assert.equal(without.body.token, undefined, 'The browser gets no token');

    const secondOne = await callFn('/login', {
      username: 'pk_anna',
      password: PASS,
      without_token: true,
      passkey: anna.signIn(await options('second_factor'), { origin: appOrigin(APP_HASH) }),
    });
    assert.equal(secondOne.status, 200, 'The app also counts as a second factor');
  });

  await t.test('an app with a different or no registered certificate is rejected', async tt => {
    const foreign = crypto.createHash('sha256').update('fremdes-zertifikat').digest();
    environment({ PASSKEY_ANDROID_CERTIFICATES: APP_HASH.toString('hex') });
    tt.after(() => {
      environment({ PASSKEY_ANDROID_CERTIFICATES: undefined });
    });
    const r = await callFn('/passkey/login', {
      response: anna.signIn(await options(), { origin: appOrigin(foreign) }),
      with_token: true,
    });
    assert.equal(r.status, 401);
    environment({ PASSKEY_ANDROID_CERTIFICATES: undefined });
    const without = await callFn('/passkey/login', {
      response: anna.signIn(await options(), { origin: appOrigin(APP_HASH) }),
      with_token: true,
    });
    assert.equal(without.status, 401, 'Without an entry the server accepts no app');
  });

  await t.test('the registered app adds a passkey with its token, only after the step-up', async tt => {
    environment({ PASSKEY_ANDROID_CERTIFICATES: APP_HASH.toString('hex') });
    await db.run('DELETE FROM users WHERE username = $1', ['pk_carl']);
    await db.run(
      'INSERT INTO users (username,password_hash,is_admin,is_active,email_verified) VALUES ($1,$2,false,true,true)',
      ['pk_carl', hash],
    );
    const carl = (await db.get('SELECT id FROM users WHERE username=$1', ['pk_carl'])).id;
    tt.after(async () => {
      environment({ PASSKEY_ANDROID_CERTIFICATES: undefined });
      await db.run('DELETE FROM users WHERE id = $1', [carl]);
    });
    const token = await _req('src/account/deviceAuth/deviceToken.js').createToken(carl, 'Pixel');
    const bearer = { authorization: `Bearer ${token}` };
    const without = await callFn('/passkey/register/options', {}, undefined, bearer);
    assert.deepEqual(
      [without.status, without.body.code],
      [400, 'current_password_required'],
      'a token alone mints no login',
    );

    const phone = authenticator();
    const foreign = crypto.createHash('sha256').update('fremdes-zertifikat').digest();
    const o1 = await callFn('/passkey/register/options', { password: PASS }, undefined, bearer);
    assert.equal(o1.status, 200, JSON.stringify(o1.body));
    const wrongApp = await callFn(
      '/passkey/register',
      { response: phone.register(o1.body.options.challenge, appOrigin(foreign)), name: 'Pixel' },
      undefined,
      bearer,
    );
    assert.equal(wrongApp.status, 400, 'an app with another certificate registers nothing');

    const o2 = await callFn('/passkey/register/options', { password: PASS }, undefined, bearer);
    const r = await callFn(
      '/passkey/register',
      { response: phone.register(o2.body.options.challenge, appOrigin(APP_HASH)), name: 'Pixel' },
      undefined,
      bearer,
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const list = await callFn('/passkeys', undefined, undefined, bearer);
    assert.deepEqual(
      list.body.passkeys.map((/** @type {{ name: unknown }} */ p) => p.name),
      ['Pixel'],
    );
  });

  await t.test('deleting needs the password', async () => {
    const c = await sess('pk_bert');
    const list = (await callFn('/passkeys', undefined, c)).body.passkeys;
    assert.equal(list.length, 2);
    /** @param {string} id @param {{ password?: string }} body */
    const removeIt = (id, body) =>
      fetch(`${basis}/passkeys/${id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', cookie: c },
        body: JSON.stringify(body),
      });
    assert.equal((await (await removeIt(list[0].id, {})).json()).code, 'current_password_required');
    for (const p of list) assert.equal((await (await removeIt(p.id, { password: PASS })).json()).deleted, 1);
    assert.equal((await callFn('/passkey/login', { response: bert.signIn(await options()) })).status, 401);
  });

  /** @param {number} uid */
  const count = async uid => (await db.get('SELECT COUNT(*)::int n FROM passkeys WHERE user_id = $1', [uid])).n;

  await t.test('with a second factor a new passkey needs the code', async () => {
    const c = (await callFn('/login', { username: 'pk_anna', password: PASS, without_token: true, code: annaCodes[0] }))
      .cookie;
    const without = await callFn('/passkey/register/options', {}, c);
    assert.equal(without.body.code, 'second_factor_required', JSON.stringify(without.body));
    const withIt = await callFn('/passkey/register/options', { code: annaCodes[1] }, c);
    assert.equal(withIt.status, 200, JSON.stringify(withIt.body));
    const r = await callFn(
      '/passkey/register',
      { response: authenticator().register(withIt.body.options.challenge) },
      c,
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await count(ids.pk_anna), 2);
  });

  await t.test('a password change revokes passkeys only on request', async () => {
    const c = await register('pk_bert', authenticator());
    /** @param {string} cookie @param {string} previous @param {string} fresh */
    const change = (cookie, previous, fresh, more = {}) =>
      callFn('/change-password', { current: previous, newPassword: fresh, ...more }, cookie);
    assert.equal((await change(c, PASS, 'zwischenPasswort-9')).status, 200);
    assert.equal(await count(ids.pk_bert), 1, 'without a request the passkeys stay');
    const c2 = (await callFn('/login', { username: 'pk_bert', password: 'zwischenPasswort-9', without_token: true }))
      .cookie;
    assert.equal((await change(c2, 'zwischenPasswort-9', PASS, { passkeys_revoked: true })).status, 200);
    assert.equal(await count(ids.pk_bert), 0, 'passkeys_widerrufen has no effect');
  });

  await t.test('resetting via mail revokes all passkeys and reports it', async tt => {
    assert.ok((await count(ids.pk_anna)) > 0);
    // A mail server that does not answer: the attempt then stands in the error log.
    await db.run(`INSERT INTO global_settings (key, value) VALUES ('smtp_host', '127.0.0.1'), ('smtp_port', '1'), ('smtp_user', 'x')
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    await db.run("UPDATE users SET email = 'pk_anna@example.org' WHERE id = $1", [ids.pk_anna]);
    tt.after(() => db.run("DELETE FROM global_settings WHERE key IN ('smtp_host', 'smtp_port', 'smtp_user')"));
    const raw = crypto.randomBytes(16).toString('hex');
    await db.run("UPDATE users SET reset_token = $1, reset_token_expires = NOW() + INTERVAL '1 hour' WHERE id = $2", [
      crypto.createHash('sha256').update(raw).digest('hex'),
      ids.pk_anna,
    ]);
    /** @type {string[]} */
    const lines = [];
    const original = console.error;
    console.error = (...a) => {
      lines.push(a.join(' '));
    };
    try {
      const r = await callFn('/reset-password', { token: raw, password: 'ganzNeuesPasswort-7' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      for (let i = 0; i < 100 && !lines.some(line => line.includes('SMTP')); i++)
        await new Promise(f => setTimeout(f, 50));
    } finally {
      console.error = original;
    }
    assert.equal(await count(ids.pk_anna), 0, 'a planted passkey survives the reset');
    assert.equal((await callFn('/passkey/login', { response: anna.signIn(await options()) })).status, 401);
    assert.ok(
      lines.some(line => line.includes('SMTP') && line.includes('example.org')),
      `no hint sent: ${lines.join('\n')}`,
    );
  });

  await t.test('an invented, changed or repurposed challenge is rejected', async () => {
    // The resetting just revoked Anna's passkeys.
    const carl = authenticator();
    await register('pk_bert', carl);
    const original = await options();
    const b = Buffer.from(original, 'base64url');
    b[30] ^= 1;
    const wrong = [
      ['erfunden', b64u(crypto.randomBytes(55))],
      ['verändert', b64u(b)],
      ['zweiter Faktor', await options('second_factor')],
    ];
    const status = [];
    for (const [, c] of wrong) status.push((await callFn('/passkey/login', { response: carl.signIn(c) })).status);
    assert.deepEqual(status, [401, 401, 401], wrong.map(([n]) => n).join(', '));
    assert.equal(
      (await callFn('/passkey/login', { response: carl.signIn(original) })).status,
      200,
      'the real one counts',
    );
  });

  await t.test('login options store nothing, a full pot only locks its purpose', async tt => {
    const { MAX_OPEN_CHALLENGES: N } = _req('src/factors/passkeys.js');
    await db.run("DELETE FROM rate_limit_attempts WHERE key LIKE 'passkey-optionen|%'");
    await db.run('DELETE FROM webauthn_challenges');
    tt.after(() => db.run("DELETE FROM webauthn_challenges WHERE challenge LIKE 'voll%'"));
    /** @param {string} purpose */
    const fill = purpose =>
      db.run(
        `INSERT INTO webauthn_challenges (challenge, user_id, purpose, expires_at)
        SELECT 'voll' || $2 || g, NULL, $2, NOW() + INTERVAL '5 minutes' FROM generate_series(1, $1::int) g`,
        [N, purpose],
      );
    const count = async () => (await db.get('SELECT count(*)::int AS n FROM webauthn_challenges')).n;
    await fill('login');
    await fill('second_factor');
    for (const purpose of ['login', 'second_factor'])
      assert.equal((await callFn('/passkey/login/options', { purpose })).status, 200, purpose);
    assert.equal(await count(), 2 * N, 'the login options created a row');
    const c = await sess('pk_bert');
    const reg = () => callFn('/passkey/register/options', { password: PASS }, c);
    assert.equal((await reg()).status, 200, 'full login buckets block registering');
    await fill('register');
    const r = await reg();
    assert.deepEqual([r.status, r.body?.code], [503, 'server_busy']);
    assert.equal(
      (await callFn('/passkey/login/options', {})).status,
      200,
      'a full registration bucket blocks logging in',
    );
    await db.run(
      `UPDATE webauthn_challenges SET expires_at = NOW() - INTERVAL '1 minute' WHERE challenge LIKE 'voll%'`,
    );
    assert.equal((await reg()).status, 200, 'the next call clears expired ones');
  });
});
