/**
 * Auth parity test (without DB).
 *
 * Counter-checks of the cases deleted on 08.11.2026 that are now executed:
 * QR login without password material and one-time → anmeldung-regeln-db A/B;
 * displayed QR validity → there B and qr-klartext-hinweis C; profile checks
 * the username → anmeldung-regeln-db C; login without a stored token →
 * there D; a silent `.catch(() => {})` is forbidden by biome/silent-catch.grit.
 * Switched to behavior on 11.11.2026: administrator sets a foreign password and
 * every password path ends the accesses → auth-sessions-db; equal bcrypt cost
 * on all paths → passwort-regel-db; sliding period and count of the cleanup →
 * token-grace-period-db. Counter-check: `loadConfig` accepts TOKEN_IDLE_DAYS=0 → red
 * “the sliding deadline cannot be switched off”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

// Build to dist/ instead of in place — see helpers/sources.js.
const _req = require('../helpers/sources').buildAndRequire();
const { assertLoginAllowed } = _req('src/account/login/loginCheck.js');
const { ARGON2_COST } = _req('src/account/credentials/passwordHash.js');
const { USERNAME_RE } = _req('src/account/nameRules.js');
const { escapeLike } = _req('src/account/deviceAuth/deviceToken.js');

test('an active, confirmed account may log in', () => {
  assert.equal(assertLoginAllowed({ is_active: 1, email_verified: 1, email: 'a@b.c' }), null);
  assert.equal(assertLoginAllowed({ is_active: true, email_verified: true, email: 'a@b.c' }), null);
  // An account entirely without e-mail (old installation, admin/admin) stays allowed
  assert.equal(assertLoginAllowed({ is_active: 1, email_verified: 0, email: null }), null);
});

test('a deactivated account is rejected — whether 0 or false', () => {
  for (const v of [0, false]) {
    const r = assertLoginAllowed({ is_active: v, email_verified: 1, email: 'a@b.c' });
    assert.equal(r?.kind, 'forbidden', `is_active=${v} must result in forbidden`);
  }
});

test('an open registration is rejected, admins excepted', () => {
  const r = assertLoginAllowed({
    is_active: 1,
    email_verified: 0,
    email: null,
    is_admin: 0,
    registration_pending: true,
  });
  assert.equal(r?.kind, 'forbidden');
  assert.equal(r?.unverified, true);
  assert.equal(
    assertLoginAllowed({ is_active: 1, email_verified: 0, email: null, is_admin: 1, registration_pending: true }),
    null,
  );
  assert.equal(
    assertLoginAllowed({ is_active: 1, email_verified: 0, email: null, is_admin: 0, registration_pending: false }),
    null,
    'an account created by an admin without an address',
  );
});

test('the username rule', () => {
  assert.ok(USERNAME_RE.test('brickfan_1'));
  assert.ok(!USERNAME_RE.test('ma'));
  assert.ok(!USERNAME_RE.test('a b'));
  assert.ok(!USERNAME_RE.test('a@b.c'), 'An e-mail address must not be a user name');

  // That PUT /profile applies it (also upper/lower case) is checked by login-rules-db.test.js.
});

test('escapeLike defuses wildcards when deleting tokens', () => {
  assert.equal(escapeLike('%'), '\\%');
  assert.equal(escapeLike('a_b'), 'a\\_b');
  assert.equal(escapeLike('abc123'), 'abc123');
});

test('the sliding deadline cannot be switched off', () => {
  // “Never” no longer exists since migration 0080: without expiry only per device,
  // over HTTPS and with rotation (token-scope-rotation-db). That the period comes from
  // the configuration and the cleanup counts is shown by token-grace-period-db.
  const { loadConfig } = _req('src/infra/config.js');
  assert.throws(() => loadConfig({ TOKEN_IDLE_DAYS: '0' }), /TOKEN_IDLE_DAYS/);
  assert.equal(loadConfig({ TOKEN_IDLE_DAYS: '23' }).tokenIdleDays, 23);
  assert.ok(ARGON2_COST.memoryCost >= 65_536 && ARGON2_COST.timeCost >= 3);
});
