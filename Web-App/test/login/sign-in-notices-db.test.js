/**
 * A sign-in from a new device reaches the owner by mail, and the web process cannot hold it back
 * (migration 0151): the database writes a notice for every session row that comes to carry an
 * account and for every new token; only confirm_known_device() with the secret of a known device,
 * the first device of a fresh account, or a genuine token renewal drops it. The jobs service mails
 * what is left, one mail per account and hour.
 *
 * Counter-checks (measured 08.12.2026, each alone, then reverted):
 *   A  in 0151 confirm_known_device() without the UPDATE that drops the notice → red: “a known
 *      device …” and “the first device …” (a mail for the known browser)
 *   B  in 0151 the trigger sign_in_session_insert deleted → red: every browser test, among them
 *      “an unknown device …” and “a session row written by the web system role …” (no notice)
 *   C  in 0151 sign_in_token_renewal() only asks for a predecessor of the same account (replaced_by,
 *      sliding, deadline dropped) → red: “a genuine renewal → no mail; a forged one → a mail, and it cannot be undone” (the forgery is silent)
 *   D  in 0151 sign_in_token_guard() returns NEW at once → red: the same test (the predecessor of
 *      the forged renewal comes back to life)
 *   E  in 0151 confirm_known_device() skips the first device (`AND false`) → red: “the first device
 *      …” (a mail right after the first sign-in)
 *   F  in 0151 confirm_known_device() records an unknown device without an open notice → red: “a
 *      device made known through an older session …” (the second session stays silent)
 *   G  in postgres/app-role.sh the REVOKE on known_devices deleted → red: “a session row written by
 *      the web system role …” (the runtime role writes devices) and, following from it, “a device made
 *      known through an older session …”
 *   H  dueAccounts() in src/account/repository/signInNotices.ts without the hour → red: “several
 *      sign-ins within an hour …” (a second mail)
 *   I  establishSession() (src/account/http/login.ts) without confirmDevice() → red: “a known
 *      device …” and “the first device …”
 *   J  lockByLink() (src/account/admin/adminActions.ts) without forgetDevices() → red: ““This wasn’t
 *      me” forgets …” (the browser from before the lock stays silent)
 *   K  (13.12.2026) in src/account/http/deviceCookie.ts the plain secret written again → red: “a plain
 *      device cookie …” (the new cookie is the plain value); fromHeader() without the plain fallback
 *      → red: the same test (a mail for the known browser); fromHeader() without decryptCookie() →
 *      red: the same test, “a known device …” and “the first device …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { environment, testData, testAccess, buildAndRequire } = require('../helpers/sources');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung' });
environment({ APP_BASE_URL: 'https://inventar.example.org' });
// The test server speaks http: without this the device cookie would need Secure and is not set.
environment({ COOKIE_SECURE: '0' });

const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const sent = mailFake();
const _req = buildAndRequire();
const { dataOrSkip, missingPrecondition } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
const notices = _req('src/account/login/signInNotices.js');
const deviceToken = _req('src/account/deviceAuth/deviceToken.js');
const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));

const PASS = 'Geraete-Passwort-1';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const LINK = /https:\/\/inventar\.example\.org\/konto-sperren#token=\S+/;
/** @param {string} s */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

test('new-device notices', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const RUNTIME_URL = process.env.TEST_DB_WEB_URL;
  if (!RUNTIME_URL || RUNTIME_URL === process.env.TEST_DB_SU_URL)
    return missingPrecondition(t, 'die Rollen sind nur unter npm test getrennt');
  const P = process.pid;
  const names = ['bekannt', 'erst', 'buendel', 'app', 'web', 'klar'].map(n => `gn_${n}_${P}`);
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  const hash = await bcrypt.hash(PASS, 4);
  /** @type {Record<string, number>} */
  const ids = {};
  for (const n of names)
    ids[n] = (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
         VALUES ($1, $2, $3, true, true) RETURNING id`,
        [n, `${n}@example.org`, hash],
      )
    ).id;
  const [known, fresh, bundle, app, web, plainOld] = names.map(n => ids[n]);
  // Accounts from before 0151 carry the mark of an earlier sign-in; only `fresh` is new.
  for (const uid of [known, bundle, app, web])
    await db.run('INSERT INTO known_devices (user_id, device_hash) VALUES ($1, NULL)', [uid]);
  const restoreMail = await enterMailServer(db);
  const webSystem = testAccess().systemWebPool;
  // The web system role reaches api_tokens only through the owner's functions (0222); the forgeries below
  // run as the system role of a combined process, which still writes the table, against the triggers.
  const tableWriter = testAccess().systemPool;
  t.after(async () => {
    await restoreMail();
    await db.run('DELETE FROM users WHERE id = ANY($1)', [Object.values(ids)]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const server = testServer(_req, { t }).base;
  /** A browser sign-in; `device` is the cookie it brings, the answer the cookie it keeps.
   * @param {string} username
   * @param {{ name: string; value: string; }} [device]
   */
  const signIn = async (username, device) => {
    const r = await fetch(`${server}/api/v2/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': FIREFOX,
        ...(device ? { cookie: `${device.name}=${device.value}` } : {}),
      },
      body: JSON.stringify({ username, password: PASS, without_token: true }),
    });
    assert.equal(r.status, 200, await r.text());
    const cookie = r.headers.getSetCookie().find(c => /^(__Host-)?device=/.test(c));
    assert.ok(cookie, 'the device cookie is set');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
    const [name, value] = cookie.split(';')[0].split('=');
    return { name, value };
  };
  /** Past the wait of the jobs service, and a mail of more than an hour ago no longer holds back.
   * @param {number} uid
   */
  const age = async uid => {
    await db.run(`UPDATE sign_in_notices SET created_at = created_at - interval '5 minutes' WHERE user_id = $1`, [uid]);
    await db.run(
      `UPDATE sign_in_notices SET sent_at = sent_at - interval '2 hours' WHERE user_id = $1 AND sent_at IS NOT NULL`,
      [uid],
    );
  };
  /** @param {string} username */
  const mailsTo = username => sent.filter(m => m.to === `${username}@example.org` && /Neue Anmeldung/.test(m.subject));
  /** The run of the jobs service for one account: how many mails it got.
   * @param {string} username
   * @param {number} uid
   */
  const run = async (username, uid) => {
    await age(uid);
    const before = mailsTo(username).length;
    await notices.sendSignInNotices();
    return mailsTo(username).slice(before);
  };
  /** @param {number} uid */
  const open = async uid =>
    (
      await db.get(
        'SELECT count(*)::int AS n FROM sign_in_notices WHERE user_id = $1 AND suppressed_at IS NULL AND sent_at IS NULL',
        [uid],
      )
    ).n;

  /** @type {{ name: string; value: string; }} */
  let device;
  await t.test('an unknown device → a mail with the browser, the time and the lock link', async () => {
    device = await signIn(names[0]);
    assert.equal(await open(known), 1, 'the notice is open');
    const mails = await run(names[0], known);
    assert.equal(mails.length, 1);
    assert.match(mails[0].text, /hat sich ein neues Gerät angemeldet/);
    assert.match(mails[0].text, /Browser «Firefox · Linux» — \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
    assert.match(mails[0].text, LINK);
    assert.equal(await open(known), 0);
  });

  await t.test('a known device → no mail', async () => {
    await signIn(names[0], device);
    const dropped = await db.get(
      `SELECT count(*)::int AS n FROM sign_in_notices WHERE user_id = $1 AND suppressed_at IS NOT NULL`,
      [known],
    );
    assert.equal(dropped.n, 1, 'the notice of the known browser is dropped');
    assert.deepEqual(await run(names[0], known), []);
  });

  await t.test('the first device of a fresh account → no mail; a second, unknown one → a mail', async () => {
    const first = await signIn(names[1]);
    assert.deepEqual(await run(names[1], fresh), [], 'the first sign-in after the registration');
    await signIn(names[1], first);
    assert.deepEqual(await run(names[1], fresh), [], 'the first browser again');
    await signIn(names[1]);
    assert.equal((await run(names[1], fresh)).length, 1, 'a second browser');
  });

  await t.test('a plain device cookie from before the encryption stays known and comes back encrypted', async () => {
    const plain = crypto.randomBytes(32).toString('base64url');
    await db.run('INSERT INTO known_devices (user_id, device_hash) VALUES ($1, $2)', [plainOld, sha(plain)]);
    const sealed = await signIn(names[5], { name: 'device', value: plain });
    assert.deepEqual(await run(names[5], plainOld), [], 'the plain cookie is still the known browser');
    assert.notEqual(sealed.value, plain);
    assert.doesNotMatch(sealed.value, /^[A-Za-z0-9_-]{43}$/, 'the new cookie holds the plain secret');
    await signIn(names[5], sealed);
    assert.deepEqual(await run(names[5], plainOld), [], 'the encrypted cookie is the same browser');
  });

  // Through the session function of 0171, the only way the web system role writes a session row.
  await t.test('a session row written by the web system role → a notice it can neither drop nor delete', async () => {
    const plain = crypto.randomBytes(24).toString('base64url');
    const sid = sha(plain);
    const version = (await db.get('SELECT session_version FROM users WHERE id = $1', [web])).session_version;
    await webSystem.query(`SELECT session_write($1, $2, now() + interval '1 hour')`, [
      sid,
      JSON.stringify({ cookie: {}, userId: web, sessionVersion: version }),
    ]);
    assert.equal(await open(web), 1);
    const own = crypto.randomBytes(32).toString('base64url');
    assert.equal(
      (await webSystem.query('SELECT confirm_known_device($1, $2) AS k', [sid, own])).rows[0].k,
      false,
      'a device of its own is no known device',
    );
    for (const [what, sql] of [
      ['delete', 'DELETE FROM sign_in_notices WHERE user_id = $1'],
      ['update', 'UPDATE sign_in_notices SET suppressed_at = now() WHERE user_id = $1'],
      ['write devices', `INSERT INTO known_devices (user_id, device_hash) VALUES ($1, repeat('a', 64))`],
      ['clean up', 'SELECT sign_in_cleanup() WHERE $1::int > 0'],
    ]) {
      await assert.rejects(webSystem.query(sql, [web]), /permission denied/, `web system role: ${what}`);
      const c = new Client({ connectionString: RUNTIME_URL });
      await c.connect();
      await assert.rejects(c.query(sql, [web]), /permission denied/, `runtime role: ${what}`).finally(() => c.end());
    }
    assert.equal(await open(web), 1, 'the notice is still open');
    assert.equal((await run(names[4], web)).length, 1);
  });

  await t.test('a device made known through an older session stays a new device for a new one', async () => {
    // The intruder shows its own secret for the owner's existing session, which has no open notice …
    const old = await db.get(
      `SELECT access_hash FROM sign_in_notices WHERE user_id = $1 AND kind = 'session' ORDER BY id DESC LIMIT 1`,
      [web],
    );
    const own = crypto.randomBytes(32).toString('base64url');
    await webSystem.query('SELECT confirm_known_device($1, $2)', [old.access_hash, own]);
    // … then writes a session of its own and shows the same secret.
    const sid = sha(crypto.randomBytes(24).toString('base64url'));
    await webSystem.query(`SELECT session_write($1, $2, now() + interval '1 hour')`, [
      sid,
      JSON.stringify({ cookie: {}, userId: web }),
    ]);
    const r = await webSystem.query('SELECT confirm_known_device($1, $2) AS k', [sid, own]);
    assert.equal(r.rows[0].k, false);
    assert.equal((await run(names[4], web)).length, 1);
  });

  await t.test('a genuine renewal → no mail; a forged one → a mail, and it cannot be undone', async () => {
    const token = await deviceToken.createToken(app, 'Pixel 9', true);
    const mails = await run(names[3], app);
    assert.equal(mails.length, 1, 'the new app token');
    assert.match(mails[0].text, /App «Pixel 9»/);
    const swap = await deviceToken.rotateToken(token, '192.0.2.10');
    assert.ok(swap?.token);
    assert.equal(await open(app), 0, 'the renewal is dropped at COMMIT');
    assert.deepEqual(await run(names[3], app), []);

    // Forged: a new row that names the live token as predecessor, without ending it.
    const live = sha(swap.token);
    const forged = sha(crypto.randomBytes(32).toString('hex'));
    const row = (await db.get('SELECT created_at FROM api_tokens WHERE token = $1', [live])).created_at;
    await assert.rejects(
      webSystem.query(`DELETE FROM api_tokens WHERE token = $1`, [live]),
      /permission denied/,
      'the web system role writes api_tokens directly',
    );
    await tableWriter.query(
      `INSERT INTO api_tokens (token, user_id, label, created_at, expires_at, hard_expires_at, previous_token)
       VALUES ($1, $2, 'Pixel 9', $3, now() + interval '30 days', now() + interval '30 days', $4)`,
      [forged, app, row, live],
    );
    assert.equal(await open(app), 1);
    assert.equal((await run(names[3], app)).length, 1, 'the forged renewal');

    // Forged with the predecessor ended passes as a renewal; reviving the predecessor is refused.
    const second = sha(crypto.randomBytes(32).toString('hex'));
    const c = await tableWriter.connect();
    try {
      await c.query('BEGIN');
      await c.query(
        `INSERT INTO api_tokens (token, user_id, label, created_at, expires_at, hard_expires_at, previous_token)
         VALUES ($1, $2, 'Pixel 9', $3, now() + interval '30 days', now() + interval '30 days', $4)`,
        [second, app, row, live],
      );
      await c.query('DELETE FROM api_tokens WHERE token = $1', [forged]);
      await c.query(
        `UPDATE api_tokens SET replaced_by = $2, sliding = false, never_expires = false,
                expires_at = now() + interval '5 minutes' WHERE token = $1`,
        [live, second],
      );
      await c.query('COMMIT');
      await assert.rejects(
        c.query(
          `UPDATE api_tokens SET replaced_by = NULL, sliding = true, expires_at = now() + interval '30 days' WHERE token = $1`,
          [live],
        ),
        /stays replaced/,
      );
    } finally {
      c.release();
    }
    const left = await db.get(
      `SELECT replaced_by, expires_at < now() + interval '10 minutes' AS cut FROM api_tokens WHERE token = $1`,
      [live],
    );
    assert.deepEqual(left, { replaced_by: second, cut: true }, 'the real device’s token ends');
  });

  await t.test('“This wasn’t me” forgets the known browsers of the account', async () => {
    const token = _req('src/account/accountLock.js').lockToken(known);
    const r = await fetch(`${server}/api/v2/auth/lock-account`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    assert.equal(r.status, 200, await r.text());
    // The owner sets a new password afterwards; here the old one stands in for it.
    await db.run('UPDATE users SET password_hash = $2 WHERE id = $1', [known, hash]);
    await signIn(names[0], device);
    assert.equal((await run(names[0], known)).length, 1, 'the browser from before the lock is new again');
  });

  await t.test('several sign-ins within an hour → one mail', async () => {
    for (let i = 0; i < 3; i++) await signIn(names[2]);
    const first = await run(names[2], bundle);
    assert.equal(first.length, 1);
    assert.equal((first[0].text.match(/Browser «Firefox · Linux»/g) ?? []).length, 3, 'all three in one mail');
    assert.match(first[0].text, /haben sich neue Geräte angemeldet/);
    await signIn(names[2]);
    // Within the hour of the mail: waits, even past the wait of the jobs service.
    await db.run(`UPDATE sign_in_notices SET created_at = created_at - interval '5 minutes' WHERE user_id = $1`, [
      bundle,
    ]);
    await notices.sendSignInNotices();
    assert.equal(mailsTo(names[2]).length, 1, 'no second mail within the hour');
    assert.equal(await open(bundle), 1, 'the fourth waits');
    const later = await run(names[2], bundle);
    assert.equal(later.length, 1, 'after the hour');
    assert.equal((later[0].text.match(/Browser «Firefox · Linux»/g) ?? []).length, 1);
  });
});
