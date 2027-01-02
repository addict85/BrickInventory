/**
 * Registration is only open at exactly '1' — display and enforcement
 * ask the same function. Yes/no settings only accept 0 or 1 when writing,
 * via the form as well as via the import.
 *
 * Counter-checks (measured 01.11.2026):
 *   A  routes/auth.ts at state e21f747 (lock only at `=== '0'`) → red from
 *      “without mail sending it stays closed and cannot be switched on” on (account created, 200)
 *   B  registrationOpen() with `!== '0'` → red: “"1" opens it” and “"false"
 *      is closed” (the display reports enabled: true)
 *   C  isValidGlobalValue() always delivers true → red: “the form only takes
 *      0 or 1” (200, "false" stored)
 *   E  (04.11.) registration_enabled again without confirmation in the import → red:
 *      “the import skips the registration”
 *   D  (02.11.) passkey/passwort_vergessen fixed true → red: “login methods
 *      only when the server supports them” (without APP_BASE_URL true); only
 *      mailBasisUrl() without mailConfigured() → red (without SMTP true)
 *   F  (04.11.) registration-status and /register without mailReady() → red:
 *      “without mail sending it stays closed …”; likewise the check when switching on
 *      in POST /settings removed
 *   G  (04.11.) activateRegistration() leaves registration_pending standing or
 *      the route does not log → red: “the administrator approves …”
 *   H  (26.11.2026) a password check back into PUT /users/:id/approve (the request
 *      carries no password) → red: “the administrator approves …” (400 instead of 200)
 *   I  (07.12.2026) the German `message` back into the /register answer → red: “"1" opens it”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const { environment, testData } = require('../helpers/sources');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { routerServer, adminProven } = require('../helpers/server');
const { mailFake } = require('../helpers/mail-fake');
const { openedUser } = require('../helpers/personal');
mailFake();
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

test('registration and yes/no settings', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  const CHEF = `reg_chef_${process.pid}`,
    PASS = 'Chef-Passwort-1',
    NEW = `reg_neu_${process.pid}`;
  const prior = await db.all(
    "SELECT key, value FROM global_settings WHERE key IN ('registration_enabled', 'smtp_secure', 'smtp_host', 'smtp_user')",
  );
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[CHEF, NEW]]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_admin, is_active, email_verified)
    VALUES ($1, $2, true, true, true) RETURNING id`,
      [CHEF, bcrypt.hashSync(PASS, 4)],
    )
  ).id;
  await db.run("DELETE FROM rate_limit_attempts WHERE key LIKE 'register|%'");
  t.after(async () => {
    await db.run(
      "DELETE FROM global_settings WHERE key IN ('registration_enabled', 'smtp_secure', 'smtp_host', 'smtp_user')",
    );
    for (const row of prior)
      await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2)', [row.key, row.value]);
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[CHEF, NEW]]);
    await db.pool.end().catch(() => {});
  });

  const { base } = routerServer(_req, {
    session: { userId: uid, isAdmin: true, ...adminProven() },
    t,
    routes: { '/api/v2/auth': 'routes/auth.js', '/api/v2': 'routes/api/settings.js' },
  });
  /** @param {string} method @param {string} path @param {unknown} [body] */
  const callIt = (method, path, body) =>
    fetch(`${base}/api/v2${path}`, {
      method: method,
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    }).then(async r => ({ status: r.status, body: await r.json() }));
  /** @param {string} value */
  const put = async value => {
    await db.run("DELETE FROM global_settings WHERE key = 'registration_enabled'");
    if (value !== null)
      await db.run("INSERT INTO global_settings (key, value) VALUES ('registration_enabled', $1)", [value]);
  };
  const register = () =>
    callIt('POST', '/auth/register', { username: NEW, email: `${NEW}@example.org`, password: 'Neues-Passwort-1' });
  /** @param {string} key */
  const saved = async key => (await db.get('SELECT value FROM global_settings WHERE key = $1', [key]))?.value;

  for (const [fall, value] of [
    ['without a row it stays closed', null],
    ['"false" ist zu', 'false'],
    ['"0" ist zu', '0'],
  ]) {
    await t.test(fall, async () => {
      await put(value);
      assert.equal((await callIt('GET', '/auth/registration-status')).body.enabled, false);
      const r = await register();
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.equal(r.body.code, 'registration_disabled');
      assert.equal(await db.get('SELECT id FROM users WHERE username = $1', [NEW]), undefined);
    });
  }

  await t.test('login methods only when the server supports them', async () => {
    const previous = process.env.APP_BASE_URL;
    t.after(() => {
      if (previous === undefined) environment({ APP_BASE_URL: undefined });
      else environment({ APP_BASE_URL: previous });
    });
    const pathList = async () => {
      const b = (await callIt('GET', '/auth/registration-status')).body;
      return [b.passkey, b.forgot_password];
    };
    await db.run("DELETE FROM global_settings WHERE key IN ('smtp_host', 'smtp_user')");
    environment({ APP_BASE_URL: undefined });
    assert.deepEqual(await pathList(), [false, false], 'without an address');
    environment({ APP_BASE_URL: 'http://192.168.1.20:3000' });
    assert.deepEqual(await pathList(), [false, false], 'IP address, without mail');
    environment({ APP_BASE_URL: 'https://inventar.example.org' });
    assert.deepEqual(await pathList(), [true, false], 'domain, without mail');
    await db.run(
      "INSERT INTO global_settings (key, value) VALUES ('smtp_host', 'mail.example.org'), ('smtp_user', 'inventar')",
    );
    assert.deepEqual(await pathList(), [true, true], 'domain and mail');
  });

  await t.test('"1" opens it', async () => {
    await put('1');
    assert.equal((await callIt('GET', '/auth/registration-status')).body.enabled, true);
    const r = await register();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // Both clients word the outcome from email_sent; a sentence of the server's would be one language.
    assert.deepEqual([r.body.message, typeof r.body.email_sent], [undefined, 'boolean']);
    assert.ok(await db.get('SELECT id FROM users WHERE username = $1', [NEW]));
  });

  await t.test('without mail sending it stays closed and cannot be switched on', async () => {
    environment({ APP_BASE_URL: 'https://inventar.example.org' });
    await db.run("DELETE FROM global_settings WHERE key IN ('smtp_host', 'smtp_user')");
    const s = (await callIt('GET', '/auth/registration-status')).body;
    assert.deepEqual([s.enabled, s.mail_delivery], [false, false], 'despite "1"');
    const r = await callIt('POST', '/auth/register', {
      username: `${NEW}_x`,
      email: `${NEW}_x@example.org`,
      password: 'Neues-Passwort-1',
    });
    assert.deepEqual([r.status, r.body.code], [403, 'registration_disabled']);
    await put('0');
    const on = await callIt('POST', '/settings', { registration_enabled: '1', admin_password: PASS });
    assert.deepEqual([on.status, on.body.code], [400, 'registration_needs_mail']);
    assert.equal(await saved('registration_enabled'), '0');
    const withMail = await callIt('POST', '/settings', {
      registration_enabled: '1',
      smtp_host: 'mail.example.org',
      smtp_user: 'inventar',
      admin_password: PASS,
    });
    assert.equal(withMail.status, 200, JSON.stringify(withMail.body));
    assert.equal(await saved('registration_enabled'), '1');
  });

  await t.test('the administrator approves an open registration', async () => {
    const { assertLoginAllowed } = _req('src/account/login/loginCheck.js');
    const fresh = (await db.get('SELECT id FROM users WHERE username = $1', [NEW])).id;
    const row = () => db.get('SELECT * FROM users WHERE id = $1', [fresh]);
    const inList = async () =>
      (await callIt('GET', '/auth/users')).body.users.find((/** @type {{ id: unknown }} */ u) => u.id === fresh);
    assert.equal((await inList()).awaiting_confirmation, true);
    assert.equal(assertLoginAllowed(await row())?.code, 'email_not_confirmed');
    const r = await callIt('PUT', `/auth/users/${fresh}/approve`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const entry = await row();
    const opened = await openedUser(_req, db, fresh);
    assert.deepEqual(
      [opened?.email, entry.email_verified, entry.registration_pending, opened?.new_email],
      [`${NEW}@example.org`, true, false, null],
    );
    assert.equal(assertLoginAllowed(entry), null);
    assert.equal((await inList()).awaiting_confirmation, false);
    assert.equal(
      (await db.get('SELECT action FROM admin_log WHERE target_id = $1 ORDER BY id DESC LIMIT 1', [fresh])).action,
      'account_unlocked',
    );
    const again = await callIt('PUT', `/auth/users/${fresh}/approve`, { admin_password: PASS });
    assert.deepEqual([again.status, again.body.code], [409, 'account_not_pending']);
  });

  await t.test('the form only takes 0 or 1', async () => {
    for (const wrong of ['false', 'true', 'ja', '']) {
      const r = await callIt('POST', '/settings', { registration_enabled: wrong });
      assert.equal(r.status, 400, `${wrong}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.code, 'value_invalid');
    }
    const smtpBefore = await saved('smtp_secure');
    assert.equal((await callIt('POST', '/settings', { smtp_secure: 'yes', admin_password: PASS })).status, 400);
    assert.equal(await saved('registration_enabled'), '1');
    assert.equal(await saved('smtp_secure'), smtpBefore);
    assert.equal((await callIt('POST', '/settings', { registration_enabled: '0', admin_password: PASS })).status, 200);
    assert.equal(await saved('registration_enabled'), '0');
  });

  await t.test('the import skips the registration', async () => {
    const fd = new FormData();
    fd.append('admin_password', PASS);
    fd.append(
      'file',
      new Blob([JSON.stringify({ global: { registration_enabled: '1' } })], { type: 'application/json' }),
      'config.json',
    );
    const r = await fetch(`${base}/api/v2/settings/import`, { method: 'POST', body: fd }).then(async x => ({
      status: x.status,
      body: await x.json(),
    }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await saved('registration_enabled'), '0', 'the import opened the registration');
    assert.deepEqual(r.body.smtp_skipped, ['registration_enabled']);
  });
});
