/**
 * Addresses and names lie sealed in `users` (migration 0260, src/infra/personalData.ts): the raw row
 * holds no plaintext, yet login, password reset and the uniqueness of an address work by the search
 * value. The jobs start seals rows from before, in the table and in a copy before a migration.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   G  changeNames() writes the plain value → red: "a changed name is stored sealed"
 * Counter-checks (planned, verify in test phase):
 *   A  registerAccount() passes k.email instead of seal(k.email, …) → red: "registration stores address and
 *      names sealed"
 *   B  accountForLogin() passes [] instead of addressSearches(name) → red: "login and reset find the account
 *      by its address" (login 401)
 *   C  normalizeAddress() without toLowerCase() → red: "login and reset find the account by its address"
 *      (the address in other case is not found)
 *   D  0261 without the unique index users_email_search → red: "the address stays unique" (no 23505)
 *   E  sealPersonalData() in startup/database.ts without d.account.sealPersonalData() → red: "the start seals
 *      legacy rows, also in a copy before a migration"
 *   F  sealAccountCopies() returns 0 at once → red: the same test (copy keeps plaintext)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';
process.env.APP_BASE_URL = 'http://localhost';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { enterMailServer } = require('../helpers/mail-fake');
const { openedUser } = require('../helpers/personal');

/** @type {{ an: string, kind: string, token?: string }[]} */
const post = [];
S.replaceServices('mail', {
  mailVerification: async (/** @type {string} */ an, /** @type {string} */ token) => {
    post.push({ an, kind: 'link', token });
    return { success: true, mode: 'smtp' };
  },
  mailRegistrationAttempt: async (/** @type {string} */ an) => {
    post.push({ an, kind: 'attempt' });
    return { success: true, mode: 'smtp' };
  },
  mailPasswordReset: async (/** @type {string} */ an) => {
    post.push({ an, kind: 'reset' });
    return { success: true };
  },
});

const db = S.testData();
const bcrypt = require(path.join(S.ROOT, 'node_modules', 'bcryptjs'));
const personal = _req('src/infra/personalData.js');
const P = `pd${process.pid}`;
const ADDRESS = `Erika.Muster_${P}@Example.org`;
const PASS = 'Erika-Passwort-2026!';
const COPY = `pre_migration_9${process.pid}`;

test('personal data sealed at rest', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const clean = async () => {
    await db.run('DELETE FROM users WHERE username LIKE $1', [`%_${P}`]);
    await db.run(
      "DELETE FROM rate_limit_attempts WHERE key LIKE 'register%' OR key LIKE 'login%' OR key LIKE 'forgot%'",
    );
    await db.run(`DROP SCHEMA IF EXISTS ${COPY} CASCADE`);
  };
  await clean();
  const regBefore = (await db.get("SELECT value FROM global_settings WHERE key = 'registration_enabled'"))?.value;
  await db.run(`INSERT INTO global_settings (key, value) VALUES ('registration_enabled', '1')
                ON CONFLICT (key) DO UPDATE SET value = '1'`);
  const mailBack = await enterMailServer(db);
  t.after(async () => {
    await clean();
    if (regBefore === undefined) await db.run("DELETE FROM global_settings WHERE key = 'registration_enabled'");
    else await db.run("UPDATE global_settings SET value = $1 WHERE key = 'registration_enabled'", [regBefore]);
    await mailBack();
    await db.pool.end().catch(() => {});
  });

  const { base } = testServer(_req, { t });
  /** @param {string} route @param {object} body */
  const callFn = async (route, body) => {
    const r = await fetch(`${base}/api/v2/auth${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  /** @param {string} name */
  const raw = name => db.get('SELECT * FROM users WHERE username = $1', [`${name}_${P}`]);
  /** @param {string | null} value @param {string} plain */
  const sealedNot = (value, plain) => {
    assert.ok(typeof value === 'string' && value.startsWith('v2:'), `not sealed: ${value}`);
    assert.ok(!value.toLowerCase().includes(plain.toLowerCase()), `plaintext in ${value}`);
  };

  await t.test('registration stores address and names sealed', async () => {
    const r = await callFn('/register', {
      username: `erika_${P}`,
      email: ADDRESS,
      first_name: 'Erika',
      last_name: 'Mustermann',
      password: PASS,
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = await raw('erika');
    assert.equal(row.email, null, 'the address waits for its link');
    sealedNot(row.new_email, ADDRESS);
    sealedNot(row.first_name, 'Erika');
    sealedNot(row.last_name, 'Mustermann');
    assert.equal(row.new_email_search, personal.addressSearch(ADDRESS));
    const link = post.find(m => m.an === ADDRESS && m.kind === 'link');
    assert.ok(link?.token, 'the link goes to the plaintext address');
    assert.equal((await callFn('/confirm-email', { token: link.token })).status, 200);
    const confirmed = await raw('erika');
    sealedNot(confirmed.email, ADDRESS);
    assert.equal(confirmed.email_search, personal.addressSearch(ADDRESS));
    assert.equal(confirmed.new_email, null);
    const opened = await openedUser(_req, db, confirmed.id);
    assert.deepEqual(
      [opened?.email, opened?.first_name, opened?.last_name],
      [ADDRESS, 'Erika', 'Mustermann'],
      'the server opens what it sealed',
    );
  });

  await t.test('login and reset find the account by its address', async () => {
    const login = await callFn('/login', { username: ADDRESS.toUpperCase(), password: PASS, without_token: true });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const before = post.length;
    assert.equal((await callFn('/forgot-password', { email: ADDRESS.toLowerCase() })).status, 200);
    assert.notEqual((await raw('erika')).reset_token, null, 'a reset link for the sealed address');
    assert.deepEqual(
      post.slice(before).map(m => [m.an, m.kind]),
      [[ADDRESS, 'reset']],
      'the reset mail goes to the stored address',
    );
  });

  await t.test('the address stays unique', async () => {
    const before = post.length;
    const r = await callFn('/register', { username: `zweit_${P}`, email: ADDRESS.toLowerCase(), password: PASS });
    assert.equal(r.status, 200, 'a taken address answers like a free one');
    assert.equal(await raw('zweit'), undefined, 'no second account with the address');
    assert.deepEqual(
      post.slice(before).map(m => m.kind),
      ['attempt'],
      'the holder learns of the attempt',
    );
    const other = (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
        [`dritt_${P}`],
      )
    ).id;
    await assert.rejects(
      db.run('UPDATE users SET email_search = $1 WHERE id = $2', [personal.addressSearch(ADDRESS), other]),
      (/** @type {any} */ e) => e.code === '23505',
    );
  });

  await t.test('a changed name is stored sealed', async () => {
    const uid = (await raw('erika')).id;
    const own = testServer(_req, { session: { userId: uid, username: `erika_${P}` }, t });
    const r = await fetch(`${own.base}/api/v2/auth/profile`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: `erika_${P}`, first_name: 'Erika-Maria' }),
    });
    assert.equal(r.status, 200, await r.text());
    sealedNot((await raw('erika')).first_name, 'Erika-Maria');
    const profile = await (await fetch(`${own.base}/api/v2/auth/profile`)).json();
    assert.deepEqual([profile.user.first_name, profile.user.email], ['Erika-Maria', ADDRESS]);
  });

  await t.test('the start seals legacy rows, also in a copy before a migration', async () => {
    const legacy = `Alt.Bestand_${P}@Example.org`;
    const uid = (
      await db.get(
        `INSERT INTO users (username, email, first_name, last_name, password_hash, is_active, email_verified)
         VALUES ($1, $2, 'Hans', 'Altmann', $3, true, true) RETURNING id`,
        [`alt_${P}`, legacy, bcrypt.hashSync(PASS, 4)],
      )
    ).id;
    const share = (
      await db.get(
        `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
         VALUES ($1, $2, 'Oma Alt', 'Hans', ARRAY['sets'], $3) RETURNING id`,
        [uid, `gast_${P}@example.org`, 'a'.repeat(64)],
      )
    ).id;
    await db.run(`CREATE SCHEMA ${COPY}`);
    await db.run(`CREATE TABLE ${COPY}.users AS SELECT * FROM users WHERE id = $1`, [uid]);

    const seal = () => _req('startup/database.js').sealPersonalData(S.testServices());
    assert.ok((await seal()) >= 3, 'table, copy and share rewritten');
    const row = await raw('alt');
    sealedNot(row.email, legacy);
    sealedNot(row.first_name, 'Hans');
    assert.equal(row.email_search, personal.addressSearch(legacy));
    const copy = await db.get(`SELECT email, last_name FROM ${COPY}.users WHERE id = $1`, [uid]);
    sealedNot(copy.email, legacy);
    sealedNot(copy.last_name, 'Altmann');
    const s = await db.get('SELECT email, invitee_name, owner_name FROM shares WHERE id = $1', [share]);
    sealedNot(s.email, `gast_${P}@example.org`);
    sealedNot(s.invitee_name, 'Oma Alt');
    sealedNot(s.owner_name, 'Hans');

    const login = await callFn('/login', { username: legacy.toLowerCase(), password: PASS, without_token: true });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(await seal(), 0, 'a second start finds nothing to do');
  });
});
