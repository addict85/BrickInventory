/**
 * The forced first-run chain asks for the password once: the login with the start password
 * stands in for the step-up of the forced password change, and that change for the step-up of
 * the forced second-factor setup. Each grant is bound to the session and its step, applies
 * once and only within five minutes; an ordinary session still needs the proof.
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   A  in requireStepUp() the `onboarding` branch removed → red: “the forced change needs no
 *      second password” (400 current_password_required)
 *   B  takeOnboardingProof() no longer deletes the grant → red: “a grant applies once”
 *   C  takeOnboardingProof() ignores `until` → red: “an expired grant is refused”
 *   D  change-password passes 'password_change' also without mustChangePassword → red: “an
 *      ordinary session still needs the password”
 *   E  takeOnboardingProof() ignores the step → red: “a grant only opens its own step”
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
const db = testData();
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const START = 'Start-Passwort-0815';
const OWN = 'Eigenes-Passwort-4711';
const P = process.pid;

/** @param {string} name */
async function account(name, { admin = false, mustChange = false } = {}) {
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  return (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified, must_change_password)
       VALUES ($1, $2, $3, $4, true, true, $5) RETURNING id`,
      [name, `${name}@example.org`, await bcrypt.hash(START, 4), admin, mustChange],
    )
  ).id;
}

/** A server whose session object the test can read and bend.
 * @param {import('node:test').TestContext} t
 */
function client(t) {
  /** @type {{ onboardingProof?: { step: string, until: number } }} */
  const session = {};
  const { base } = testServer(_req, { session, t });
  /** @param {string} method @param {string} url @param {unknown} body */
  const call = async (method, url, body) => {
    const r = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', origin: base },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  /** @param {string} name */
  const signIn = async name => {
    const r = await call('POST', '/api/v2/auth/login', { username: name, password: START, without_token: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  return { session, call, signIn };
}

test('forced onboarding: step-up grace', { timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = [`onb_a_${P}`, `onb_b_${P}`, `onb_c_${P}`, `onb_d_${P}`];
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [names]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  await t.test('the forced change needs no second password, the forced setup none either', async () => {
    await account(names[0], { admin: true, mustChange: true });
    const c = client(t);
    await c.signIn(names[0]);
    const changed = await c.call('POST', '/api/v2/auth/change-password', { newPassword: OWN });
    assert.equal(changed.status, 200, `the forced change needs no second password: ${JSON.stringify(changed.body)}`);
    const setup = await c.call('POST', '/api/v2/auth/second-factor/setup', {});
    assert.equal(setup.status, 200, `the forced setup needs no further password: ${JSON.stringify(setup.body)}`);
    assert.ok(setup.body.secret, 'a secret to set up');
  });

  await t.test('a grant applies once', async () => {
    await account(names[1], { admin: true });
    const c = client(t);
    await c.signIn(names[1]);
    assert.equal((await c.call('POST', '/api/v2/auth/second-factor/setup', {})).status, 200);
    const again = await c.call('POST', '/api/v2/auth/second-factor/setup', {});
    assert.equal(again.status, 400, 'a grant applies once');
    assert.equal(again.body.step_up, 'password');
  });

  await t.test('an expired grant is refused', async () => {
    await account(names[2], { admin: true, mustChange: true });
    const c = client(t);
    await c.signIn(names[2]);
    assert.equal(c.session.onboardingProof?.step, 'password_change', 'Precondition: grant after login');
    c.session.onboardingProof.until = Date.now() - 1;
    const r = await c.call('POST', '/api/v2/auth/change-password', { newPassword: OWN });
    assert.equal(r.status, 400, 'an expired grant is refused');
    assert.equal(r.body.code, 'current_password_required');
  });

  await t.test('a grant only opens its own step', async () => {
    await account(names[2], { admin: true, mustChange: true });
    const c = client(t);
    await c.signIn(names[2]);
    c.session.onboardingProof = { step: 'second_factor_setup', until: Date.now() + 60_000 };
    const r = await c.call('POST', '/api/v2/auth/change-password', { newPassword: OWN });
    assert.equal(r.status, 400, 'a grant only opens its own step');
  });

  await t.test('an ordinary session still needs the password', async () => {
    await account(names[3]);
    const c = client(t);
    await c.signIn(names[3]);
    assert.equal(c.session.onboardingProof, undefined, 'no grant without a forced step');
    // Even a grant planted into an ordinary session does not open the change: it is not forced.
    c.session.onboardingProof = { step: 'password_change', until: Date.now() + 60_000 };
    const r = await c.call('POST', '/api/v2/auth/change-password', { newPassword: OWN });
    assert.equal(r.status, 400, 'an ordinary session still needs the password');
    assert.equal(r.body.step_up, 'password');
    const setup = await c.call('POST', '/api/v2/auth/second-factor/setup', {});
    assert.equal(setup.status, 400, 'the voluntary setup still needs the password');
  });
});
