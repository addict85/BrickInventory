/**
 * A token check that fails (database error in the token lookup or in the request-proof lookup) is no verdict
 * on the token: the entrance and the image route answer 503 `server_busy`, never 401 — on 401 the app signs
 * out and deletes an access that is still valid. Once the database answers again, the same token works.
 *
 * Counter-checks (15.12.2026, each alone, then reverted):
 *   A  in requestUserId() the token lookup caught to `{ user: null }` again (as before) → red: “a failed token
 *      lookup …” (401 not_signed_in instead of 503)
 *   B  in sessionOrTokenForFiles() the catch back to `uid = null` → red: both “a failed … lookup” tests
 *      (401 not_signed_in instead of 503)
 *   C  unanswered() rethrowing the original error instead of server_busy → red: both “a failed … lookup”
 *      tests (500 internal_error instead of 503)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, environment } = require('../helpers/sources');
environment({ APP_BASE_URL: 'http://localhost' });
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

test('a failed token check answers 503, not 401', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `tokencheck_${process.pid}`;
  const PASS = 'Token-Pruefung-9';
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, $2, true, true) RETURNING id`,
      [NAME, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: {}, t });
  /** @param {string} target @param {string} token */
  const call = async (target, token) => {
    const r = await fetch(base + target, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const json = await r.json().catch(() => /** @type {null} */ (null));
    return `${r.status} ${json?.code ?? ''}`.trim();
  };
  const login = await fetch(`${base}/api/v2/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: NAME, password: PASS, label: 'Probe' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  /** Breaks one lookup for the duration of [body]; the token's own row stays untouched.
   * @param {string} sql
   * @param {string} undo
   * @param {() => Promise<void>} body
   */
  const broken = async (sql, undo, body) => {
    await db.run(sql);
    try {
      await body();
    } finally {
      await db.run(undo);
    }
  };

  await t.test('a failed token lookup answers 503 at the entrance and on images', async () => {
    await broken(
      'ALTER TABLE api_tokens RENAME COLUMN scope TO scope_broken',
      'ALTER TABLE api_tokens RENAME COLUMN scope_broken TO scope',
      async () => {
        assert.equal(await call('/api/v2/sets', token), '503 server_busy');
        assert.equal(await call('/images/sets/none.jpg', token), '503 server_busy');
      },
    );
  });

  await t.test('a failed request-proof lookup answers 503 at the entrance and on images', async () => {
    await broken(
      'ALTER TABLE request_keys RENAME TO request_keys_broken',
      'ALTER TABLE request_keys_broken RENAME TO request_keys',
      async () => {
        assert.equal(await call('/api/v2/sets', token), '503 server_busy');
        assert.equal(await call('/images/sets/none.jpg', token), '503 server_busy');
      },
    );
  });

  await t.test('afterwards the same token works: nothing was signed out', async () => {
    assert.equal(await call('/api/v2/sets', token), '200');
    assert.equal(await call('/api/v2/sets', 'not-a-token'), '401 not_signed_in');
  });
});
