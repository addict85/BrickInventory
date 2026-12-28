/**
 * Revoking app accesses: only the full identifier from the device list; the login
 * is enough, for a foreign access too (docs/SECURITY-DESIGN.md). “All others” goes in
 * one request and leaves the own access in place. The owner gets a hint.
 *
 * Counter-checks (measured 09.11.2026, each alone):
 *   A  in PATH (src/contract/base.ts) tokenId back to /^[A-Za-z0-9_-]{1,64}$/
 *      → red: “a prefix of the identifier is rejected” (200 instead of 400)
 *   B  (26.11.2026) a password check back into DELETE /settings/tokens/:tokenId
 *      → red: “a foreign access ends without password …” (400 instead of 200)
 *   C  notifyInBackground() deleted on revocation → red: “a foreign access ends without password, and the owner gets a notice”
 *   D  in andere-beenden `null` instead of the own hash passed to
 *      deleteOtherAccesses → red: “all others: … the own one stays”
 *   E  deleteAccess without `user_id = $1` → red: “a foreign account
 *      revokes nothing”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const _req = S.buildAndRequire();

/** @type {{ an: string, kind: string, name?: string }[]} */
const sent = [];
require('../helpers/sources').replaceServices('mail', {
  mailConfigured: async () => true,
  mailAccountNotice: async (
    /** @type {string} */ an,
    /** @type {string} */ _name,
    /** @type {string} */ kind,
    /** @type {import('../helpers/mail-fake').NoticeDetails} */ o,
  ) => {
    sent.push({ an, kind, name: o.passkey });
    return { success: true };
  },
});

const db = S.testData();
const auth = _req('src/account/deviceAuth/deviceToken.js');
const tokenCache = _req('src/account/deviceAuth/tokenCache.js');
const { testServer } = require('../helpers/server');
const { dataOrSkip } = require('../helpers/db');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Widerruf-Passwort-1';
const NAMES = [`widerruf_a_${process.pid}`, `widerruf_b_${process.pid}`];

test('revoking app accesses', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [NAMES]);
  /** User ids, as the database returns them. @type {number[]} */
  const ids = [];
  for (const n of NAMES)
    ids.push(
      (
        await db.get(
          `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, $3, true, true) RETURNING id`,
          [n, `${n}@example.org`, await bcrypt.hash(PASS, 4)],
        )
      ).id,
    );
  const [uidA, uidB] = ids;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db
      .run('DELETE FROM rate_limit_attempts WHERE key LIKE $1 OR key LIKE $2', [`%|${uidA}|%`, `%|${uidB}|%`])
      .catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const { base } = testServer(_req, { session: {}, t });
  /** @param {string} method @param {string} route @param {string} token @param {unknown} [body] */
  const callFn = async (method, route, token, body) => {
    const r = await fetch(base + '/api/v2' + route, {
      method: method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => /** @type {null} */ (null)) };
  };
  /** @param {string} token */
  const tokenId = token => auth.tokenDigest(token).slice(0, 16);
  /** @param {string} token */
  const applies = async token => {
    tokenCache.emptyTokenCache();
    return (await callFn('GET', '/settings/tokens', token)).status === 200;
  };
  /** @param {string} kind @param {number} count */
  const hints = async (kind, count) => {
    for (let i = 0; i < 60 && sent.filter(m => m.kind === kind).length < count; i++)
      await new Promise(r => setTimeout(r, 25));
    return sent.filter(m => m.kind === kind);
  };

  const own = await auth.createToken(uidA, 'Telefon', true);
  const foreign = await auth.createToken(uidA, 'Tablet', true);

  await t.test('a prefix of the identifier is rejected', async () => {
    for (const part of [
      '0',
      tokenId(foreign).slice(0, 1),
      tokenId(foreign).slice(0, 15),
      tokenId(foreign).toUpperCase(),
    ]) {
      const r = await callFn('DELETE', `/settings/tokens/${part}`, own, { password: PASS });
      assert.equal(r.status, 400, `${part}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(await applies(foreign), true, 'a prefix revoked the access');
  });

  await t.test('a foreign account revokes nothing', async () => {
    const tokB = await auth.createToken(uidB, 'Fremd', true);
    const r = await callFn('DELETE', `/settings/tokens/${tokenId(foreign)}`, tokB);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.deleted, 0);
    assert.equal(await applies(foreign), true, 'another account revoked the access');
  });

  await t.test('a foreign access ends without password, and the owner gets a notice', async () => {
    const r = await callFn('DELETE', `/settings/tokens/${tokenId(foreign)}`, own);
    assert.deepEqual([r.status, r.body.deleted], [200, 1], JSON.stringify(r.body));
    assert.equal(await applies(foreign), false);
    assert.equal(await applies(own), true, 'the own session went along');
    assert.deepEqual(await hints('access_ended', 1), [
      { an: `${NAMES[0]}@example.org`, kind: 'access_ended', name: 'Tablet' },
    ]);
  });

  await t.test('the device ends its own access without password', async () => {
    const short = await auth.createToken(uidA, 'Abmelden', true);
    const r = await callFn('DELETE', `/settings/tokens/${tokenId(short)}`, short);
    assert.deepEqual([r.status, r.body.deleted], [200, 1], JSON.stringify(r.body));
    assert.equal(await applies(short), false);
    assert.equal((await hints('access_ended', 2)).length, 1, 'signing out oneself reports as a foreign revocation');
  });

  await t.test('all others: one call without password, the own one stays', async () => {
    const x = await auth.createToken(uidA, 'X', true),
      y = await auth.createToken(uidA, 'Y', true);
    const r = await callFn('POST', '/settings/sessions/end-others', own, { accesses: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.accesses, 2);
    assert.deepEqual([await applies(x), await applies(y), await applies(own)], [false, false, true]);
    assert.equal((await hints('accesses_ended', 1)).length, 1);
  });
});
