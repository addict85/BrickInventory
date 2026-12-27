/**
 * Token families: a replaced token stays as „verbraucht“. If it comes
 * back after the grace period (use or exchange), somebody has copied it:
 * the whole family ends including the successor, the owner gets a mail.
 * Other devices of the same account stay logged in.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  in endOverlap() only delete, not mark → red:
 *      “the predecessor is marked as used”
 *   B  reportReuse() not called in checkToken() → red:
 *      “the exchange with the used one locks the family” (B still applies)
 *   C  in lockFamily() `a.created_at = v.token_family` deleted → red:
 *      “the other device stays logged in”
 *   D  notifyInBackground() removed in reportReuse() → red:
 *      “the owner gets exactly one mail”
 *   E  REUSE_GRACE_PERIOD_S set to 0 → red: “a straggler in the
 *      grace period locks nothing”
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
const { dataOrSkip } = require('../helpers/db');

/** @type {{ an: string, kind: string, name: unknown }[]} */
const sent = [];
require('../helpers/sources').replaceServices('mail', {
  mailConfigured: async () => true,
  mailAccountNotice: async (
    /** @type {string} */ an,
    /** @type {string} */ _name,
    /** @type {string} */ kind,
    /** @type {{ passkey?: unknown }} */ o,
  ) => {
    sent.push({ an, kind, name: o.passkey });
    return { success: true };
  },
});

const db = S.testData();
const auth = _req('src/account/deviceAuth/deviceToken.js');
const tokenCache = _req('src/account/deviceAuth/tokenCache.js');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const NAME = `familie_${process.pid}`,
  PASS = 'Familien-Passwort-1';

test('token family with reuse detection', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, $3, true, true) RETURNING id`,
      [NAME, `${NAME}@example.org`, await bcrypt.hash(PASS, 4)],
    )
  ).id;

  const app = express();
  app.use(express.json());
  app.use('/api/v2/auth', require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  const srv = app.listen(0);
  const basis = `http://localhost:${srv.address().port}/api/v2/auth`;
  t.after(async () => {
    await new Promise(r => srv.close(r));
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  /**
   * @param {string} route
   * @param {string | null} token
   * @param {Record<string, unknown>} [body]
   */
  const callFn = async (route, token, body) => {
    const r = await fetch(basis + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => /** @type {null} */ (null)) };
  };
  /** @param {string} label */
  const signIn = async label => {
    const r = await callFn('/login', null, { username: NAME, password: PASS, label, never_expires: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.token;
  };
  /** @param {string} token */
  const applies = async token => {
    tokenCache.emptyTokenCache();
    return (await callFn('/me', token)).status === 200;
  };
  const consumed = async () =>
    (await db.all('SELECT token FROM api_tokens_consumed WHERE user_id = $1', [uid])).map(row => row.token);
  // Every login reports its new access (token_added); here the warning is counted.
  const warnings = () => sent.filter(m => m.an === `${NAME}@example.org` && m.kind !== 'token_added');
  /** @param {number} count */
  const mails = async count => {
    for (let i = 0; i < 60 && warnings().length < count; i++) await new Promise(r => setTimeout(r, 25));
    return warnings();
  };

  const a = await signIn('Pixel');
  const another = await signIn('Tablet');
  const swapped = await callFn('/rotate-token', a, {});
  assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
  const b = swapped.body.token;

  await t.test('the predecessor is marked as used', async () => {
    assert.equal(await applies(b), true, 'the first use of the successor');
    assert.deepEqual(await consumed(), [auth.tokenDigest(a)]);
    assert.equal(await applies(a), false, 'the predecessor is no longer valid after the overlap');
  });

  await t.test('a straggler in the grace period locks nothing', async () => {
    assert.equal((await callFn('/rotate-token', a, {})).status, 401);
    assert.equal(await applies(b), true, 'a request still in flight with the old one locks out the device');
    assert.deepEqual(await mails(0), []);
  });

  await t.test('the exchange with the used one locks the family', async () => {
    await db.run(`UPDATE api_tokens_consumed SET consumed_at = NOW() - INTERVAL '2 minutes' WHERE user_id = $1`, [uid]);
    assert.equal((await callFn('/rotate-token', a, {})).status, 401);
    assert.equal(await applies(b), false, 'the successor of the copied token stays valid');
    assert.deepEqual(await consumed(), [], 'the family is gone including the note');
  });

  await t.test('the other device stays logged in', async () => {
    assert.equal(await applies(another), true);
  });

  await t.test('the owner gets exactly one mail', async () => {
    assert.deepEqual(await mails(1), [{ an: `${NAME}@example.org`, kind: 'token_reused', name: 'Pixel' }]);
    assert.equal((await callFn('/me', a)).status, 401);
    await new Promise(r => setTimeout(r, 100));
    assert.equal((await mails(1)).length, 1, 'a second attempt sends no second mail');
  });

  await t.test('orphaned marks are cleared by the background run', async () => {
    const c2 = await callFn('/rotate-token', another, {});
    assert.equal(await applies(c2.body.token), true);
    assert.equal((await consumed()).length, 1, 'precondition: a note of the living family');
    await auth.tokensCleanup();
    assert.equal((await consumed()).length, 1, 'the note of a living family stays');
    await db.run('DELETE FROM api_tokens WHERE user_id = $1', [uid]);
    await auth.tokensCleanup();
    assert.deepEqual(await consumed(), []);
  });
});
