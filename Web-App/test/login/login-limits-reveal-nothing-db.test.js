/**
 * The login's brakes answer alike for an account with a second factor, one without, and an unknown
 * name, and they do not link a username to its address: whoever pushes one name to a limit learns
 * nothing about which names exist or belong together (security review 4, W1 and W2).
 *
 * Counter-checks (measured 01.12.2026, each on its own):
 *   A  in checkCredentials() the daily limit again answered with refusal('too_many',
 *      'account_daily_limit') for unknown names and accounts without a factor → red: “above the daily
 *      limit …” (429 against 401 credentials_or_code_invalid for the account with a factor)
 *   B  in checkCredentials() `'braked'` again answered with refusal('too_many', …) → red: “under the
 *      account's brake …” (429 for the account's own address, 401 for a foreign one)
 *   C  _key() in loginLimiter.ts again keyed on the account instead of the entered name → red: “five
 *      failed attempts on the username …” (the own address got 429 from this address)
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
const AUTH = require('../helpers/sources').mounting('auth');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

test.after(() => db.pool.end().catch(() => {}));

test('login limits reveal no account and link no names', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const zf = _req('src/factors/secondFactor.js');
  const { encrypt, searchValue } = _req('src/infra/secret.js');
  const P = process.pid;
  const PASS = 'richtiges-Passwort-17';
  const names = { factor: `ol_mit_${P}`, plain: `ol_ohne_${P}`, braked: `ol_bremse_${P}`, local: `ol_adr_${P}` };
  const all = Object.values(names);
  await db.run('DELETE FROM users WHERE username = ANY($1)', [all]);
  t.after(() => db.run('DELETE FROM users WHERE username = ANY($1)', [all]).catch(() => {}));
  /** @type {Record<string, number>} */
  const id = {};
  for (const n of all)
    id[n] = (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
         VALUES ($1, $2, $3, true, true) RETURNING id`,
        [n, `${n}@example.org`, await bcrypt.hash(PASS, 4)],
      )
    ).id;
  await db.run('INSERT INTO second_factor (user_id, secret, active) VALUES ($1, $2, true)', [
    id[names.factor],
    encrypt(zf.base32(crypto.randomBytes(20)), zf.secondFactorContext(id[names.factor])),
  ]);
  /** @param {string} key @param {number} n */
  const counter = (key, n) =>
    db.run(
      `INSERT INTO rate_limit_attempts (key, count, first_at, last_at) VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (key) DO UPDATE SET count = $2, first_at = NOW(), last_at = NOW()`,
      [key, n],
    );
  const { base } = testServer(_req, { t });
  /** @param {string} username @param {string} password @param {string} [code] */
  const signIn = async (username, password, code) => {
    const r = await fetch(`${base}${AUTH}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password, without_token: true, ...(code ? { code } : {}) }),
    });
    return `${r.status} ${(await r.json()).code}`;
  };

  await t.test('above the daily limit: the same answer with and without a factor and for an unknown name', async () => {
    const unknown = `ol_niemand_${P}`;
    await counter(`login-tag|konto:${id[names.factor]}`, 50);
    await counter(`login-tag|konto:${id[names.plain]}`, 50);
    await counter(`login-tag|name:${searchValue('anmeldename', unknown)}`, 50);
    const withCode = [];
    const without = [];
    for (const n of [names.factor, names.plain, unknown]) {
      withCode.push(await signIn(n, 'geraten-xyz-123', '123456'));
      without.push(await signIn(n, 'geraten-xyz-123'));
    }
    assert.deepEqual(withCode, Array(3).fill('401 credentials_or_code_invalid'));
    assert.deepEqual(without, Array(3).fill('401 second_factor_required'));
    // Without a factor the right password does not open the account above the limit either.
    assert.equal(await signIn(names.plain, PASS), '401 second_factor_required');
    assert.equal(await signIn(names.plain, PASS, '123456'), '401 credentials_or_code_invalid');
  });

  await t.test("under the account's brake: its address answers like a foreign one", async () => {
    await counter(`login-name|konto:${id[names.braked]}`, 10);
    const answers = [
      await signIn(`${names.braked}@example.org`, 'geraten-xyz-123'),
      await signIn(`ol_fremd_${P}@example.org`, 'geraten-xyz-123'),
      await signIn(`ol_unbekannt_${P}`, 'geraten-xyz-123'),
      await signIn(names.braked, PASS),
    ];
    assert.deepEqual(answers, Array(4).fill('401 second_factor_required'));
  });

  await t.test('five failed attempts on the username lock it here, not its address', async () => {
    for (let i = 0; i < 5; i++) await signIn(names.local, `falsch-${i}`);
    assert.equal(await signIn(names.local, 'falsch-5'), '429 too_many_failed_attempts', 'the own lock is explicit');
    assert.deepEqual(
      [await signIn(`${names.local}@example.org`, 'falsch-6'), await signIn(`ol_fremd2_${P}@example.org`, 'falsch-6')],
      ['401 second_factor_required', '401 second_factor_required'],
    );
  });
});
