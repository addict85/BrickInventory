/**
 * is_admin of the access is a boolean on every path: token with scope
 * `voll` true, with `app` false; requireSessionOrToken passes it on to req.apiUser like that.
 *
 * Counter-checks (measured on 11.11.2026):
 *   A  in checkToken() back to `… ? 1 : 0` → red: both parts
 *   B  in requireSessionOrToken `is_admin: user.is_admin ? 1 : 0` → red: “requireSessionOrToken
 *      passes a boolean on”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();

test('Verwalterrecht als boolean', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const A = _req('src/account/deviceAuth/deviceToken.js');
  const name = `vb_${process.pid}`;
  const { id } = await db.get(
    `INSERT INTO users (username, password_hash, is_admin) VALUES ($1, 'x', true) RETURNING id`,
    [name],
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [id]);
    await db.pool.end().catch(() => {});
  });
  const full = await A.createToken(id, 'voll', false, null, { scope: 'voll' });
  const app = await A.createToken(id, 'app', false, null, { scope: 'app' });

  await t.test('a token with scope full carries true, with app false', async () => {
    assert.equal((await A.checkToken(full)).user?.is_admin, true);
    assert.equal((await A.checkToken(app)).user?.is_admin, false);
  });

  await t.test('requireSessionOrToken passes a boolean on', async () => {
    const { requireSessionOrToken } = _req('src/account/http/inbox.js').guardFor(
      require('../helpers/sources').testServices(),
    );
    for (const [token, want] of [
      [full, true],
      [app, false],
    ]) {
      /** @type {Record<string, string>} */
      const headers = { authorization: `Bearer ${token}` };
      // Like an Express request: the request proof reads the API level through req.get().
      /** @type {Record<string, unknown> & { apiUser?: { is_admin: boolean } }} */
      const req = {
        method: 'GET',
        path: '/x',
        originalUrl: '/x',
        headers,
        ip: '127.0.0.1',
        get: (/** @type {string} */ h) => headers[h.toLowerCase()],
      };
      await new Promise((next, error) => {
        const res = {
          status: () => res,
          json: (/** @type {unknown} */ r) => error(new Error(JSON.stringify(r))),
          setHeader: () => {},
        };
        requireSessionOrToken(req, res, next);
      });
      assert.ok(req.apiUser, 'the proof sets apiUser');
      assert.equal(req.apiUser.is_admin, want);
    }
  });
});
