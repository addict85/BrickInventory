/**
 * Administrator steps take a fresh proof (src/account/http/stepUp.ts, requireAdminStepUp): creating
 * accounts, roles, activity, approval, password, second factor, deleting, and the global values of
 * POST /settings. Administrators always have a code generator (test/helpers/admin.js), so the proof is a
 * factor code, here one recovery code per step. A browser session without proof is refused with
 * `step_up`; after one proof a short window in the session covers the next steps, and it closes after its
 * idle time. Personal values of POST /settings stay without proof.
 *
 * Counter-checks (each alone):
 *   A  requireAdminStepUp() removed from DELETE /api/v2/auth/users/:id (routes/auth/users.ts) → red:
 *      “DELETE /api/v2/auth/users/:id: without proof … refused” (500 step-up undecided)
 *   B  the same and its contract entry back to legacyConfirmation() → red: the same test (200, gone)
 *   C  POST /settings always stepUpNotNeeded (routes/api/settingsGlobal.ts) → red:
 *      “global values without proof refused”
 *   D  requireAdminStepUp() without the window check → red: “one proof covers the next steps”
 *   E  the window check without `now <= until` → red: “after the idle time the window is closed”
 *   F  releaseAfterNewFactor() not called in routes/auth/secondFactor.ts → red: “confirming the own new …”
 *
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
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { adminWithFactor } = require('../helpers/admin');
const db = testData();
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Verwalter-Beweis-1';
const P = process.pid;

/** @param {string} name @param {boolean} admin @returns {Promise<number>} */
async function account(name, admin) {
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  return (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
       VALUES ($1, $2, $3, $4, true, true) RETURNING id`,
      [name, `${name}@alt.example`, await bcrypt.hash(PASS, 4), admin],
    )
  ).id;
}

test('administrator steps take a fresh proof', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = ['chef', 'ziel', 'neu'].map(n => `asu_${n}_${P}`);
  const [CHEF, TARGET, NEW] = names;
  const chef = await account(CHEF, true);
  /** One-time proofs: each recovery code proves exactly one step. */
  const codes = await adminWithFactor(_req, chef);
  const target = await account(TARGET, false);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [names]).catch(() => {});
    await db.run("DELETE FROM global_settings WHERE key = 'default_price_condition' AND value = 'U'").catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /** @type {Record<string, any>} */
  const session = { userId: chef, username: CHEF, isAdmin: true };
  const { base } = testServer(_req, { session, t });
  /** @param {string} key @param {Record<string, unknown>} [body] */
  const call = async (key, body = {}) => {
    const [method, pattern] = key.split(' ');
    const r = await fetch(base + pattern.replace(':id', String(target)), {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  /** @param {{ status: number, body: any }} r @param {string} code */
  const refused = (r, code) => {
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.deepEqual([r.body.code, r.body.step_up], [code, 'second_factor'], JSON.stringify(r.body));
  };
  const closeWindow = () => delete session.adminRelease;

  /** Every admin step with a body that succeeds once proven; the deleting one last. */
  /** @type {Record<string, Record<string, unknown>>} */
  const STEPS = {
    'POST /api/v2/auth/users': { username: NEW, password: 'Lang-genug-Passwort-1' },
    'PUT /api/v2/auth/users/:id/admin': { is_admin: false },
    'PUT /api/v2/auth/users/:id/active': { is_active: true },
    'PUT /api/v2/auth/users/:id/password': { password: 'Lang-genug-Passwort-2' },
    'DELETE /api/v2/auth/users/:id/second-factor': {},
    'POST /api/v2/settings': { default_price_condition: 'U' },
    'DELETE /api/v2/auth/users/:id': {},
  };
  for (const [key, body] of Object.entries(STEPS)) {
    await t.test(
      `${key}: without proof and with the password alone refused, wrong code refused, right one accepted`,
      async () => {
        closeWindow();
        refused(await call(key, body), 'second_factor_required');
        refused(await call(key, { ...body, admin_password: PASS }), 'second_factor_required');
        refused(await call(key, { ...body, code: '000000' }), 'second_factor_wrong');
        const r = await call(key, { ...body, code: codes.shift() });
        assert.equal(r.status, 200, JSON.stringify(r.body));
      },
    );
  }

  await t.test('the steps without proof changed nothing', async () => {
    const created = await db.get('SELECT count(*)::int AS n FROM users WHERE username = $1', [NEW]);
    assert.equal(created.n, 1, 'created exactly once, by the proven call');
  });

  await t.test('global values without proof refused, personal values save without one', async () => {
    closeWindow();
    refused(await call('POST /api/v2/settings', { default_price_condition: 'N' }), 'second_factor_required');
    const v = await db.get("SELECT value FROM global_settings WHERE key = 'default_price_condition'");
    assert.equal(v?.value, 'U', 'the refused call wrote nothing');
    const own = await call('POST /api/v2/settings', { language: 'de' });
    assert.equal(own.status, 200, JSON.stringify(own.body));
  });

  await t.test('one proof covers the next steps', async () => {
    closeWindow();
    const first = await call('PUT /api/v2/auth/users/:id/approve', { code: codes.shift() });
    assert.equal(first.body.step_up, undefined, JSON.stringify(first.body));
    assert.ok(session.adminRelease, 'the proof opened the window');
    const next = await call('POST /api/v2/settings', { default_price_condition: 'U' });
    assert.equal(next.status, 200, JSON.stringify(next.body));
  });

  await t.test('confirming the own new second factor covers the next administrator step', async () => {
    const fresh = await account(NEW, true);
    const before = { ...session };
    Object.assign(session, { userId: fresh, username: NEW });
    const zf = _req('src/factors/secondFactor.js');
    const setup = await call('POST /api/v2/auth/second-factor/setup', { password: PASS });
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    closeWindow();
    const code = zf.hotp(zf.fromBase32(setup.body.secret), zf.timeStep(Date.now()));
    const wrong = await call('POST /api/v2/auth/second-factor/confirm', { code: '000000' });
    assert.deepEqual([wrong.status, session.adminRelease], [400, undefined], 'a wrong code opens nothing');
    const confirmed = await call('POST /api/v2/auth/second-factor/confirm', { code });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const next = await call('POST /api/v2/settings', { default_price_condition: 'U' });
    assert.equal(next.status, 200, JSON.stringify(next.body));
    for (const k of Object.keys(session)) delete session[k];
    Object.assign(session, before);
  });

  await t.test('after the idle time the window is closed', async () => {
    session.adminRelease = { until: Date.now() - 1000, max: Date.now() + 60_000 };
    refused(await call('POST /api/v2/settings', { default_price_condition: 'U' }), 'second_factor_required');
  });
});
