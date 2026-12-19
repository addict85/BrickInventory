/**
 * Daily limit per account: a known device (the browser's device cookie) bypasses the brake per
 * account; after 50 failed attempts in 24 hours the password therefore only counts together with
 * the code of the second factor. Unknown devices count together, every known one on its own: a
 * stranger thus does not lock the owner out on the owner's devices. The owner with a factor still gets
 * in, without a factor via „Passwort vergessen“ (that clears the counters); he gets a mail.
 *
 * Above the limit the refusal is a missing or wrong code's (401), not a 429 of its own: that told an
 * account from an unknown name and linked its username to its address (security review 4, W1/W2;
 * login-limits-reveal-nothing-db.test.js).
 *
 * Counter-checks (measured 14.11.2026, each on its own):
 *   A  in checkCredentials() the query dailyLimitReached() switched off → red: “above the
 *      limit: the password alone is not enough …” (200 instead of 401) and “… with code it continues”
 *   B  in loginFailed() the daily counter not increased → red: “the 50th failed attempt
 *      reaches the limit …” and “above the limit …”
 *   C  the exception for code and active factor deleted → red: “… with code it continues”
 *   D  deleteDailyLimit() deleted in setPasswordBack() → red: “after forgot
 *      password the password works again”
 *
 * Counter-checks for the separation of known addresses (measured 15.11.2026):
 *   E  in _tagKey() always delivered `login-tag|${tokenId}` → red: “the 50th failed attempt …”
 *      (the shared counter rose), the two following ones and “50 failed attempts by a
 *      stranger …” (429 instead of 200)
 *   F  in deleteDailyLimit() the deletion with prefix deleted → red: “after forgot
 *      password …” (counter of the known address stayed)
 *
 * Counter-checks for the unlock link (measured 16.11.2026, each on its own):
 *   G  in overDailyLimit() offerRelease() deleted → red: “at an unknown
 *      address an unlock link comes …” (no mail)
 *   H  in _tagKey() the unlock not respected → red: the same check (429 after the link)
 *   I  in approveLogin() the one-time check deleted → red: the same check (the link
 *      counted twice)
 *   J  in approveLogin() the signature not checked → red: the same check (a link for
 *      another account counted)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { environment, testData, buildAndRequire } = require('../helpers/sources');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung', APP_BASE_URL: 'http://localhost' });

const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { until } = require('../helpers/time');
const AUTH = require('../helpers/sources').mounting('auth');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

test.after(() => db.pool.end().catch(() => {}));

test('daily login limit per account', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const sent = mailFake();
  t.after(await enterMailServer(db));
  const zf = _req('src/factors/secondFactor.js');
  const { encrypt } = _req('src/infra/secret.js');
  const P = process.pid;
  const WITHOUT = `tg_ohne_${P}`,
    WITH = `tg_mit_${P}`,
    PASS = 'richtiges-Passwort-17';
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[WITHOUT, WITH]]);
  t.after(() => db.run('DELETE FROM users WHERE username = ANY($1)', [[WITHOUT, WITH]]).catch(() => {}));
  /** @type {Record<string, number>} */
  const id = {};
  for (const n of [WITHOUT, WITH])
    id[n] = (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
         VALUES ($1, $2, $3, true, true) RETURNING id`,
        [n, `${n}@example.org`, await bcrypt.hash(PASS, 4)],
      )
    ).id;
  const secret = zf.base32(crypto.randomBytes(20));
  await db.run('INSERT INTO second_factor (user_id, secret, active) VALUES ($1, $2, true)', [
    id[WITH],
    encrypt(secret, zf.secondFactorContext(id[WITH])),
  ]);
  /** A fresh code: the same step counts only once, hence reset beforehand. */
  const code = async () => {
    await db.run('UPDATE second_factor SET last_step = 0 WHERE user_id = $1', [id[WITH]]);
    return zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now()));
  };
  const { base } = testServer(_req, { t });
  const DEVICE = `tagesgrenze-${P}`.padEnd(43, 'x');
  /** @param {string} name @param {string} password @param {string} [withCode] */
  const signIn = async (name, password, withCode) => {
    const r = await fetch(`${base}${AUTH}/login`, {
      method: 'POST',
      // A fixed device secret: the first successful sign-in makes this browser known.
      headers: { 'content-type': 'application/json', cookie: `device=${DEVICE}; __Host-device=${DEVICE}` },
      body: JSON.stringify({
        username: name,
        password: password,
        without_token: true,
        ...(withCode ? { code: withCode } : {}),
      }),
    });
    return { status: r.status, body: await r.json().catch(() => /** @type {null} */ (null)) };
  };
  /** The shared counter of unknown devices, or with `atHere` the one of this known device.
   * @param {string} name
   * @param {boolean} atHere
   */
  const tagKey = async (name, atHere) => {
    if (!atHere) return `login-tag|konto:${id[name]}`;
    const b = await db.get('SELECT key FROM rate_limit_attempts WHERE key LIKE $1', [
      `login-known-device|%|konto:${id[name]}`,
    ]);
    return `login-tag|konto:${id[name]}|d:${b.key.split('|')[1]}`;
  };
  /** @param {string} name @param {boolean} [atHere] */
  const dailyCounter = async (name, atHere) =>
    (await db.get('SELECT count FROM rate_limit_attempts WHERE key = $1', [await tagKey(name, atHere)]))?.count ?? 0;
  /** @param {string} name @param {number} n @param {boolean} [atHere] */
  const setCounter = async (name, n, atHere) =>
    db.run(
      `INSERT INTO rate_limit_attempts (key, count, first_at, last_at) VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (key) DO UPDATE SET count = $2, first_at = NOW(), last_at = NOW()`,
      [await tagKey(name, atHere), n],
    );

  // Both accounts log in once on this device: it is known from now on.
  assert.equal((await signIn(WITHOUT, PASS)).status, 200);
  assert.equal((await signIn(WITH, PASS, await code())).status, 200);

  await t.test('the 50th failed attempt reaches the limit, the owner gets a mail', async () => {
    await setCounter(WITHOUT, 48, true);
    assert.equal((await signIn(WITHOUT, 'falsch-geraten-1')).status, 401);
    assert.equal(await dailyCounter(WITHOUT, true), 49, 'a failed attempt from a known device counts');
    assert.equal(await dailyCounter(WITHOUT), 0, '… on this device, not in the shared counter');
    assert.equal((await signIn(WITHOUT, 'falsch-geraten-2')).status, 401);
    assert.equal(await dailyCounter(WITHOUT, true), 50);
    assert.ok(
      await until(() => sent.some(m => m.to === `${WITHOUT}@example.org` && /50 fehlgeschlagene/.test(m.text)), 10_000),
      'no mail to the owner',
    );
  });

  await t.test('above the limit: the password alone is not enough, even from the known device', async () => {
    const r = await signIn(WITHOUT, PASS);
    assert.equal(r.status, 401, JSON.stringify(r.body));
    assert.equal(r.body.code, 'second_factor_required');
    assert.equal(r.body.second_factor, true, 'the UI offers the code field');
    // Without a factor even a code does not help; the response does not reveal the password.
    assert.equal((await signIn(WITHOUT, PASS, '123456')).body.code, 'credentials_or_code_invalid');
    assert.equal((await signIn(WITHOUT, 'falsch', '123456')).body.code, 'credentials_or_code_invalid');
  });

  await t.test('… with code it continues, without not', async () => {
    await setCounter(WITH, 50, true);
    assert.equal((await signIn(WITH, PASS)).body?.code, 'second_factor_required');
    const r = await signIn(WITH, PASS, await code());
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await signIn(WITH, 'falsch-geraten', await code())).status, 401);
  });

  await t.test('after forgot password the password works again', async () => {
    const link = `tg-link-${P}`;
    await db.run(`UPDATE users SET reset_token = $1, reset_token_expires = NOW() + INTERVAL '1 hour' WHERE id = $2`, [
      _req('src/account/deviceAuth/deviceToken.js').tokenDigest(link),
      id[WITHOUT],
    ]);
    const fresh = 'neues-Passwort-nach-Link-17';
    const r = await fetch(`${base}${AUTH}/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: link, password: fresh }),
    });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual([await dailyCounter(WITHOUT), await dailyCounter(WITHOUT, true)], [0, 0]);
    // The refusals above the limit counted at this address and name like any failed attempt; that lock
    // of five is the requester's own and not what this test is about.
    const { searchValue } = _req('src/infra/secret.js');
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', [
      `login|%|${searchValue('anmeldename', WITHOUT.toLowerCase())}`,
    ]);
    assert.equal((await signIn(WITHOUT, fresh)).status, 200);
  });

  await t.test('50 failed attempts by a stranger do not lock the known device, an unknown one is locked', async () => {
    const fresh = 'neues-Passwort-nach-Link-17';
    await setCounter(WITHOUT, 50);
    const r = await signIn(WITHOUT, fresh);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // Without a known row the same device is foreign: there the shared counter applies.
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', [`login-known-device|%|konto:${id[WITHOUT]}`]);
    assert.equal((await signIn(WITHOUT, fresh)).body?.code, 'second_factor_required');
  });

  await t.test('at an unknown address an unlock link comes; it unlocks it, once', async () => {
    const fresh = 'neues-Passwort-nach-Link-17';
    const links = () =>
      sent
        .filter(m => m.to === `${WITHOUT}@example.org`)
        .map(m => /\/anmeldung-freigeben#token=(\S+)/.exec(m.text)?.[1])
        .filter(Boolean);
    assert.ok(await until(() => links().length > 0, 10_000), 'no approval link to the owner');
    assert.equal((await signIn(WITHOUT, 'falsch-noch-einmal')).body?.code, 'second_factor_required');
    assert.equal(await until(() => links().length > 1, 300), false, 'only one mail per address and hour');
    /** @param {string} token */
    const release = token =>
      fetch(`${base}${AUTH}/approve-login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      }).then(async r => ({ status: r.status, body: await r.json() }));
    const [token] = links();
    const [uid, ...rest] = token.split('.');
    const forged = [String(id[WITH]), ...rest].join('.');
    assert.equal((await release(forged)).body.code, 'approval_link_invalid', 'Signature');
    assert.equal(Number(uid), id[WITHOUT]);
    const r = await release(token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await release(token)).body.code, 'approval_link_invalid', 'only once');
    const a = await signIn(WITHOUT, fresh);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    // Refusals above the limit count like any failed attempt (a failed login's answer, a failed login's count).
    assert.ok((await dailyCounter(WITHOUT)) >= 50, 'the shared counter stays for other addresses');
  });
});
