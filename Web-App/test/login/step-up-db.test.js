/**
 * Step-up for the account-takeover steps (change e-mail, change password, change or disable
 * the second factor, delete the account) and for every step that creates lasting access
 * (permanent token, QR access, passkey, joining a household): every route marked `stepUp` in
 * the contract rejects a call without proof and accepts one with it — for a browser session and
 * an app token alike. With an active factor only the factor counts (code, recovery code, passkey),
 * without one the password; each proof applies once. Everything else needs no proof.
 *
 * Counter-checks (measured 30.11.2026, each alone):
 *   A  requireStepUp() removed from DELETE /api/v2/auth/account (routes/auth.ts) → red:
 *      “DELETE /api/v2/auth/account: without proof” (500 step-up undecided instead of 400)
 *   B  same, and its contract entry back to legacyConfirmation() → red: “… without proof”
 *      (200: the account is gone) and “every stepUp route is tested here”
 *   C  in checkStepUp() the password accepted while a factor is active → red:
 *      “with a factor the password alone is not enough”
 *   D  checkCode() no longer consumes the TOTP step → red: “a code applies once”
 *   F  PUT /auth/profile always stepUpNotNeeded → red: “PUT /api/v2/auth/profile: without
 *      proof, wrong and right password”
 *   G  runDueTakeovers() without factors.disable → red: “after the admin's recovery …”
 * Counter-checks (measured 01.12.2026, each alone):
 *   H  requireStepUp() removed from POST /auth/token-create → red: “lasting access: without
 *      proof, wrong and right password” and “lasting access with a factor …” (500 undecided)
 *   I  the same in POST /auth/qr-token → red: the same two tests
 *   J  passkey register/options back to “without a factor a passkey deletes only with the password” → red: “lasting access: without
 *      proof, wrong and right password”; the same for DELETE /passkeys/:id → red: “without a
 *      factor a passkey deletes only with the password”
 *   K  requireStepUp() reading `code` instead of the route's `factor_code` → red: “an app token
 *      joins a household only with the factor's code”
 *   L  requireStepUp() removed from household/redeem → red: “joining a household: without proof …”
 *      and “an app token joins …”
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';
process.env.APP_BASE_URL = 'https://lego.test';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { openedUser } = require('../helpers/personal');
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { authenticator } = require('../helpers/webauthn');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const { decrypt } = _req('src/infra/secret.js');
const { passwordFits } = _req('src/account/credentials/passwordHash.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Schritt-Passwort-1';
const P = process.pid;

/** Every route with `stepUp` and a body that would succeed with a proof. */
const ROUTES = [
  'PUT /api/v2/auth/profile',
  'POST /api/v2/auth/change-password',
  'POST /api/v2/auth/second-factor/setup',
  'POST /api/v2/auth/second-factor/disable',
  'POST /api/v2/auth/second-factor/codes',
  'DELETE /api/v2/auth/passkeys/:id',
  'POST /api/v2/auth/passkey/register/options',
  'DELETE /api/v2/auth/account',
  'POST /api/v2/auth/token-create',
  'POST /api/v2/auth/qr-token',
  'POST /api/v2/settings/household/redeem',
];
/** Marked `stepUp` too, but with a window instead of a proof each time: voucher-release-db.test.js. */
const REVEAL = [
  'POST /api/v2/vouchers/:id/plaintext',
  'POST /api/v2/vouchers/:id/pdf-grant',
  'POST /api/v2/vouchers/export/pdf-grant',
];
/** Marked `stepUp` too, with a grace period for app tokens: mass-deletion-step-up-db.test.js. */
const MASS_DELETION = ['DELETE /api/v2/trash', 'DELETE /api/v2/trash/:id', 'DELETE /api/v2/inventory'];
/** Marked `stepUp` too, they need a mail server: test/security/share-lasting-access-db.test.js. */
const SHARES = ['POST /api/v2/shares', 'POST /api/v2/shares/:id/extend'];
/** Marked `stepUp` too, switching needs a passkey first: test/login/passkey-only-db.test.js. */
const PASSKEY_ONLY = ['PUT /api/v2/auth/passkey-only'];
/** Marked `stepUp` too, with a window in the admin's session: test/account/admin-step-up-db.test.js; the import of the
 * settings file, a form: test/security/step-protection-db.test.js. */
const ADMIN = [
  'POST /api/v2/settings',
  'POST /api/v2/settings/import',
  'POST /api/v2/auth/users',
  'PUT /api/v2/auth/users/:id/admin',
  'PUT /api/v2/auth/users/:id/active',
  'PUT /api/v2/auth/users/:id/approve',
  'PUT /api/v2/auth/users/:id/password',
  'DELETE /api/v2/auth/users/:id',
  'DELETE /api/v2/auth/users/:id/second-factor',
  'DELETE /api/v2/auth/users/:id/announced',
];
/** The steps that create lasting access, with a body that succeeds once proven. */
const LASTING = {
  'POST /api/v2/auth/token-create': { label: 'Probe', scope: 'app' },
  'POST /api/v2/auth/qr-token': {},
  'POST /api/v2/auth/passkey/register/options': {},
};

/** @param {string} name */
async function account(name, admin = false) {
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  return (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
       VALUES ($1, $2, $3, $4, true, true) RETURNING id`,
      [name, `${name}@alt.example`, await bcrypt.hash(PASS, 4), admin],
    )
  ).id;
}
/** @returns the recovery codes
 * @param {number} uid
 */
async function withFactor(uid) {
  await zf.beginSetup(uid);
  const codes = await zf.confirmSetup(uid, await totp(uid, 0));
  assert.ok(Array.isArray(codes), 'Precondition: factor active');
  return codes;
}
/** A code of the step `offset` steps away; a used step and every earlier one no longer apply.
 * @param {number} uid
 * @param {number} offset
 */
function totp(uid, offset) {
  const row = db.get('SELECT secret FROM second_factor WHERE user_id = $1', [uid]);
  return row.then(r =>
    zf.hotp(zf.fromBase32(decrypt(r.secret, zf.secondFactorContext(uid))), zf.timeStep(Date.now()) + offset),
  );
}

test('step-up for the takeover steps', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = ['plain', 'factor', 'token', 'admin', 'lost', 'grant', 'grantf', 'host', 'apptok'].map(
    n => `su_${n}_${P}`,
  );
  const [plain, factor, tokenAccount, admin, lost, grant, grantF, host, appTok] = await Promise.all(
    names.map((n, i) => account(n, i === 3)),
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [names]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /** @param {number} uid @param {number} i */
  const server = (uid, i) =>
    testServer(_req, { session: { userId: uid, username: names[i], isAdmin: i === 3 }, t }).base;
  const anonymous = testServer(_req, { t }).base;
  /** @param {string} base @param {string} key @param {object} [body] @param {string | null} [token] */
  const call = async (base, key, body = {}, token = null) => {
    const [method, url] = key.split(' ');
    const r = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  /** @param {{ status: number, body: Record<string, any> }} r @param {string} code @param {string} stepUp */
  const refused = (r, code, stepUp) => {
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.code, code, JSON.stringify(r.body));
    assert.equal(r.body.step_up, stepUp, JSON.stringify(r.body));
  };
  /** @param {{ status: number, body: Record<string, any> }} r */
  const ok = r => assert.ok(r.status === 200 && r.body.success, JSON.stringify(r.body));

  await t.test('every stepUp route is tested here', () => {
    const { CONTRACT } = _req('src/contract/index.js');
    const marked = Object.keys(CONTRACT).filter(k => CONTRACT[k].stepUp);
    assert.deepEqual(
      marked.sort(),
      [...ROUTES, ...REVEAL, ...MASS_DELETION, ...SHARES, ...PASSKEY_ONLY, ...ADMIN].sort(),
    );
  });

  // ── Without a second factor: the password ──
  const s = server(plain, 0);
  await t.test('PUT /api/v2/auth/profile: names alone need no proof', async () => {
    ok(await call(s, 'PUT /api/v2/auth/profile', { first_name: 'Erika' }));
  });
  await t.test('PUT /api/v2/auth/profile: without proof, wrong and right password', async () => {
    const body = { email: `su_${P}@neu.example` };
    refused(await call(s, 'PUT /api/v2/auth/profile', body), 'current_password_required', 'password');
    refused(
      await call(s, 'PUT /api/v2/auth/profile', { ...body, password_current: 'falsch-falsch' }),
      'current_password_wrong',
      'password',
    );
    assert.equal((await openedUser(_req, db, plain))?.new_email, null);
    ok(await call(s, 'PUT /api/v2/auth/profile', { ...body, password_current: PASS }));
    assert.equal((await openedUser(_req, db, plain))?.new_email, body.email);
  });
  await t.test('POST /api/v2/auth/second-factor/setup: the password first', async () => {
    refused(await call(s, 'POST /api/v2/auth/second-factor/setup'), 'current_password_required', 'password');
    const r = await call(s, 'POST /api/v2/auth/second-factor/setup', { password: PASS });
    ok(r);
    assert.ok(r.body.secret);
    await db.run('DELETE FROM second_factor WHERE user_id = $1', [plain]);
  });
  await t.test('POST /api/v2/auth/change-password: without proof, then with the old password', async () => {
    const body = { newPassword: 'Schritt-Passwort-2' };
    refused(await call(s, 'POST /api/v2/auth/change-password', body), 'current_password_required', 'password');
    ok(await call(s, 'POST /api/v2/auth/change-password', { ...body, current: PASS }));
    const hash = (await db.get('SELECT password_hash FROM users WHERE id = $1', [plain])).password_hash;
    assert.equal(await passwordFits('Schritt-Passwort-2', hash), true);
  });

  // ── With a second factor: only the factor ──
  const key = authenticator('lego.test', 'https://lego.test');
  const f = server(factor, 1);
  await t.test('Precondition: a passkey, then TOTP', async () => {
    const o = await call(f, 'POST /api/v2/auth/passkey/register/options', { password: PASS });
    ok(o);
    ok(await call(f, 'POST /api/v2/auth/passkey/register', { response: key.register(o.body.options.challenge) }));
  });
  let codes = await withFactor(factor);
  const assertion = async () =>
    key.signIn(
      (await call(anonymous, 'POST /api/v2/auth/passkey/login/options', { purpose: 'second_factor' })).body.options
        .challenge,
    );

  await t.test('with a factor the password alone is not enough', async () => {
    const r = await call(f, 'POST /api/v2/auth/second-factor/codes', { password: PASS });
    refused(r, 'second_factor_required', 'second_factor');
    assert.equal(r.body.passkey, true, 'the client may offer the passkey');
    refused(
      await call(f, 'POST /api/v2/auth/second-factor/codes', { code: '000000' }),
      'second_factor_wrong',
      'second_factor',
    );
  });
  await t.test('a code applies once', async () => {
    const code = await totp(factor, 1);
    const r = await call(f, 'POST /api/v2/auth/second-factor/codes', { code });
    ok(r);
    codes = r.body.codes;
    refused(await call(f, 'POST /api/v2/auth/second-factor/codes', { code }), 'second_factor_wrong', 'second_factor');
  });
  await t.test('passkeys are the factor: register/options and delete need the proof', async () => {
    refused(await call(f, 'POST /api/v2/auth/passkey/register/options'), 'second_factor_required', 'second_factor');
    ok(await call(f, 'POST /api/v2/auth/passkey/register/options', { passkey: await assertion() }));
    const id = (await db.get('SELECT id FROM passkeys WHERE user_id = $1', [factor])).id;
    const del = `DELETE /api/v2/auth/passkeys/${id}`;
    refused(await call(f, del), 'second_factor_required', 'second_factor');
    const r = await call(f, del, { code: codes[0] });
    ok(r);
    assert.equal(r.body.deleted, 1);
  });
  await t.test('POST /api/v2/auth/change-password and PUT /api/v2/auth/profile with a recovery code', async () => {
    refused(
      await call(f, 'POST /api/v2/auth/change-password', { newPassword: 'Schritt-Passwort-3', current: PASS }),
      'second_factor_required',
      'second_factor',
    );
    ok(await call(f, 'POST /api/v2/auth/change-password', { newPassword: 'Schritt-Passwort-3', code: codes[1] }));
    const email = { email: `su_f_${P}@neu.example` };
    refused(await call(f, 'PUT /api/v2/auth/profile', email), 'second_factor_required', 'second_factor');
    ok(await call(f, 'PUT /api/v2/auth/profile', { ...email, code: codes[3] }));
  });
  await t.test('POST /api/v2/auth/second-factor/disable: without proof, then with a code', async () => {
    refused(await call(f, 'POST /api/v2/auth/second-factor/disable'), 'second_factor_required', 'second_factor');
    assert.equal(await zf.isActive(factor), true);
    ok(await call(f, 'POST /api/v2/auth/second-factor/disable', { code: codes[2] }));
    assert.equal(await zf.isActive(factor), false);
  });
  await t.test('without a factor a passkey deletes only with the password', async () => {
    const o = await call(f, 'POST /api/v2/auth/passkey/register/options', { password: 'Schritt-Passwort-3' });
    ok(o);
    const fresh = authenticator('lego.test', 'https://lego.test');
    const r = await call(f, 'POST /api/v2/auth/passkey/register', {
      response: fresh.register(o.body.options.challenge),
    });
    ok(r);
    const del = `DELETE /api/v2/auth/passkeys/${r.body.passkey.id}`;
    refused(await call(f, del), 'current_password_required', 'password');
    ok(await call(f, del, { password: 'Schritt-Passwort-3' }));
  });

  // ── Steps that create lasting access ──
  const g = server(grant, 5);
  await t.test('lasting access: without proof, wrong and right password', async () => {
    for (const [key, body] of Object.entries(LASTING)) {
      refused(await call(g, key, body), 'current_password_required', 'password');
      refused(await call(g, key, { ...body, password: 'falsch-falsch' }), 'current_password_wrong', 'password');
      ok(await call(g, key, { ...body, password: PASS }));
    }
    const tokens = await db.get('SELECT COUNT(*)::int AS n FROM api_tokens WHERE user_id = $1', [grant]);
    assert.equal(tokens.n, 1, 'exactly the proven token-create minted one');
  });
  const gf = server(grantF, 6);
  const grantCodes = await withFactor(grantF);
  await t.test('lasting access with a factor: its code, not the password', async () => {
    let i = 0;
    for (const [key, body] of Object.entries(LASTING)) {
      refused(await call(gf, key, { ...body, password: PASS }), 'second_factor_required', 'second_factor');
      ok(await call(gf, key, { ...body, code: grantCodes[i++] }));
    }
  });

  const hostSession = server(host, 7);
  const invite = async () => (await call(hostSession, 'POST /api/v2/settings/household/invite')).body.code;
  /** @param {unknown} sub */
  const linked = async sub =>
    !!(await db.get('SELECT 1 FROM account_links WHERE main_user_id = $1 AND sub_user_id = $2', [host, sub]));
  await t.test('joining a household: without proof, wrong and right password', async () => {
    const code = await invite();
    assert.ok(code, 'Precondition: an invitation');
    const key = 'POST /api/v2/settings/household/redeem';
    refused(await call(g, key, { code }), 'current_password_required', 'password');
    refused(await call(g, key, { code, password: 'falsch-falsch' }), 'current_password_wrong', 'password');
    assert.equal(await linked(grant), false);
    ok(await call(g, key, { code, password: PASS }));
    assert.equal(await linked(grant), true);
  });
  await t.test("an app token joins a household only with the factor's code", async () => {
    const login = await call(anonymous, 'POST /api/v2/auth/login', { username: names[8], password: PASS, label: 'P' });
    ok(login);
    const token = login.body.token;
    const key = 'POST /api/v2/settings/household/redeem';
    refused(await call(anonymous, key, { code: await invite() }, token), 'current_password_required', 'password');
    await withFactor(appTok);
    const code = await invite();
    refused(await call(anonymous, key, { code, password: PASS }, token), 'second_factor_required', 'second_factor');
    assert.equal(await linked(appTok), false);
    ok(await call(anonymous, key, { code, factor_code: await totp(appTok, 1) }, token));
    assert.equal(await linked(appTok), true);
  });

  // ── An app token: the same rule ──
  await t.test('an app token needs the proof just as a session does', async () => {
    const login = await call(anonymous, 'POST /api/v2/auth/login', {
      username: names[2],
      password: PASS,
      label: 'Probe',
    });
    ok(login);
    const token = login.body.token;
    assert.ok(token);
    const pw = { newPassword: 'Schritt-Passwort-4' };
    refused(
      await call(anonymous, 'POST /api/v2/auth/change-password', pw, token),
      'current_password_required',
      'password',
    );
    refused(
      await call(anonymous, 'PUT /api/v2/auth/profile', { email: `su_t_${P}@neu.example` }, token),
      'current_password_required',
      'password',
    );
    await withFactor(tokenAccount);
    refused(
      await call(anonymous, 'POST /api/v2/auth/second-factor/disable', { password: PASS }, token),
      'second_factor_required',
      'second_factor',
    );
    refused(
      await call(anonymous, 'DELETE /api/v2/auth/account', { password: PASS }, token),
      'second_factor_required',
      'second_factor',
    );
    assert.ok(await db.get('SELECT 1 FROM users WHERE id = $1', [tokenAccount]), 'the account is still there');
    ok(await call(anonymous, 'DELETE /api/v2/auth/account', { code: await totp(tokenAccount, 1) }, token));
    assert.equal(await db.get('SELECT 1 FROM users WHERE id = $1', [tokenAccount]), undefined);
  });

  // ── The way back when the factor is lost ──
  await t.test("after the admin's recovery the password is the proof again", async () => {
    await withFactor(lost);
    const [adminCode] = await withFactor(admin);
    const l = server(lost, 4);
    refused(
      await call(l, 'DELETE /api/v2/auth/account', { password: PASS }),
      'second_factor_required',
      'second_factor',
    );
    // The recovery is an administrator step: the admin proves it with its own factor.
    const r = await call(server(admin, 3), `DELETE /api/v2/auth/users/${lost}/second-factor`, { code: adminCode });
    ok(r);
    await db.run(`UPDATE admin_takeovers SET effective_at = NOW() - INTERVAL '1 minute' WHERE target_id = $1`, [lost]);
    await _req('src/account/admin/adminActions.js').runDueTakeovers();
    assert.equal(await zf.isActive(lost), false, 'the factor is gone');
    const log = await db.all('SELECT action FROM admin_log WHERE admin_id = $1 AND target_id = $2', [admin, lost]);
    assert.ok(
      log.some(row => row.action === 'second_factor_removed'),
      JSON.stringify(log),
    );
    // The recovery ended every access: a fresh login.
    const { session_version } = await db.get('SELECT session_version FROM users WHERE id = $1', [lost]);
    const again = testServer(_req, {
      session: { userId: lost, username: names[4], isAdmin: false, sessionVersion: session_version },
      t,
    }).base;
    refused(await call(again, 'DELETE /api/v2/auth/account'), 'current_password_required', 'password');
    ok(await call(again, 'DELETE /api/v2/auth/account', { password: PASS }));
  });

  await t.test('DELETE /api/v2/auth/account: without proof', async () => {
    refused(await call(s, 'DELETE /api/v2/auth/account'), 'current_password_required', 'password');
    assert.ok(await db.get('SELECT 1 FROM users WHERE id = $1', [plain]));
  });
});
