/**
 * PUT /settings is the account's own settings route for web and app: it stores the language the web app
 * saves there, and it never writes a server-wide value, which stays with POST /settings (admin).
 *
 * Counter-checks (measured 15.12.2026, each alone, dist rebuilt):
 *   A  'language' dropped from the allowed keys of putSettings() (routes/api/settings.ts) → red:
 *      “PUT /settings stores the account's language”
 *   B  'registration_enabled' added to those keys → red: “PUT /settings writes no server-wide value”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

test('PUT /settings: the account route of both apps', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `settings_put_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const { id } = await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [id]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const base = testServer(_req, { session: { userId: id }, t }).base;
  const call = async (method, path, body) => {
    const r = await fetch(`${base}/api/v2${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json() };
  };

  await t.test("PUT /settings stores the account's language", async () => {
    const r = await call('PUT', '/settings', { language: 'en', currency: 'CHF' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.updated, 2);
    const raw = await call('GET', '/settings/raw');
    assert.equal(raw.body.settings.language, 'en');
    assert.equal(raw.body.settings.currency, 'CHF');
  });

  await t.test('PUT /settings writes no server-wide value', async () => {
    const before = await db.get(`SELECT value FROM global_settings WHERE key = 'registration_enabled'`);
    const r = await call('PUT', '/settings', { registration_enabled: before?.value === '1' ? '0' : '1' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.updated, 0);
    const after = await db.get(`SELECT value FROM global_settings WHERE key = 'registration_enabled'`);
    assert.equal(after?.value, before?.value);
    const own = await db.get(`SELECT 1 AS x FROM user_settings WHERE user_id = $1 AND key = 'registration_enabled'`, [
      id,
    ]);
    assert.equal(own, undefined, 'a server-wide key became an account value');
  });
});
