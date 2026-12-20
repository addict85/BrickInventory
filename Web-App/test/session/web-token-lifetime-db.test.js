/**
 * A device access minted in the browser (POST /auth/token-create) never binds a request key, so its hard end is
 * WEB_TOKEN_MAX_DAYS, not the app's TOKEN_MAX_DAYS; a QR or app sign-in keeps the longer one.
 *
 * Counter-checks (20.12.2026, not yet run; each alone):
 *   A  devicesTokenIssue() back to `fixedDays = null` → red: “a token made in the browser ends after
 *      WEB_TOKEN_MAX_DAYS” (90 instead of 12 days)
 *   B  createToken() taking WEB_TOKEN_MAX_DAYS for every token → red: “an app sign-in keeps TOKEN_MAX_DAYS”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
S.environment({ TOKEN_MAX_DAYS: '90', WEB_TOKEN_MAX_DAYS: '12' });
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = S.testData();
const auth = _req('src/account/deviceAuth/deviceToken.js');

const NAME = `webtoken_${process.pid}`;
const daysAhead = (/** @type {string | Date} */ v) => (new Date(v).getTime() - Date.now()) / 86_400_000;

test('lifetime of a token made in the browser', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const login = S.testServices().login;
  /** @param {string} token */
  const hardEnd = async token =>
    (await db.get('SELECT hard_expires_at FROM api_tokens WHERE token = $1', [auth.tokenDigest(token)]))
      .hard_expires_at;

  await t.test('a token made in the browser ends after WEB_TOKEN_MAX_DAYS', async () => {
    const issued = await login.devicesTokenIssue(uid, 'Skript', 'app', '127.0.0.1');
    assert.ok(Math.abs(daysAhead(await hardEnd(issued.token)) - 12) < 1, String(await hardEnd(issued.token)));
  });

  await t.test('an app sign-in keeps TOKEN_MAX_DAYS', async () => {
    const token = await auth.createToken(uid, 'App', true);
    assert.ok(Math.abs(daysAhead(await hardEnd(token)) - 90) < 1, String(await hardEnd(token)));
  });
});
