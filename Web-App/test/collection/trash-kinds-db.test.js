/**
 * The trash keeps its stored kinds `teil` and `figur`; on the wire a client that speaks API version 3
 * (X-App-Api) reads `part` and `minifig`, the released app (2) and the browser (no header) the stored
 * values. Restoring answers the same way. The plan behind it: docs/adr/0005-trash-kinds-english.md.
 *
 * Counter-checks (measured 12.12.2026, each alone):
 *   A  kindForClient() returns the entry unchanged → red: “a client with API version 3 reads English kinds”
 *   B  ENGLISH_TRASH_KINDS_FROM set to 2 → red: “the released app and the browser read the stored kinds”
 *   C  the restore route without kindForClient() → red: “restoring answers in the client's kinds”
 *   D  (20.12.2026) the `res.set(sunset)` line in contractRouter removed → red: “the released app is told the
 *      sunset”; `appBelow` dropped from the trash route → red: “a current client and the browser get no
 *      Deprecation”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, routerFrom, testAccess } = require('../helpers/sources');
const { dataOrSkip } = require('../helpers/db');
const _req = buildAndRequire();
const express = require(path.join(ROOT, 'node_modules', 'express'));
const { tokenDigest } = _req('src/account/deviceAuth/deviceToken.js');

test('trash kinds on the wire', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `trash_kinds_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (
    await db.get(`INSERT INTO users (username, password_hash, email_verified) VALUES ($1, 'x', true) RETURNING id`, [
      name,
    ])
  ).id;
  const token = crypto.randomBytes(24).toString('hex');
  await db.run('INSERT INTO api_tokens (token, user_id, label, expires_at) VALUES ($1, $2, $3, NULL)', [
    tokenDigest(token),
    uid,
    'trash-kinds',
  ]);
  /** @param {string} type @param {string} number @param {number | null} colorId */
  const entry = (type, number, colorId) =>
    db.get(
      `INSERT INTO trash (user_id, type, number, color_id, label, rows) VALUES ($1, $2, $3, $4, 'x', '{}'::jsonb) RETURNING id`,
      [uid, type, number, colorId],
    );
  await entry('teil', '3001', 5);
  await entry('figur', 'sw0001', null);
  await entry('set', '10333-1', null);

  const app = express();
  app.use(express.json());
  app.use('/api/v2', routerFrom(_req, 'routes/api/trash.js'));
  const srv = app.listen(0);
  t.after(async () => {
    srv.closeAllConnections();
    srv.close();
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await testAccess()
      .notification.close()
      .catch(() => {});
    await db.pool.end();
  });
  const basis = `http://localhost:${srv.address().port}/api/v2`;
  /** @param {string} p @param {Record<string, string>} [headers] @param {string} [method] */
  const call = async (p, headers = {}, method = 'GET') => {
    const r = await fetch(basis + p, { method, headers: { Authorization: `Bearer ${token}`, ...headers } });
    return { status: r.status, body: await r.json(), headers: r.headers };
  };
  const kinds = (/** @type {any} */ body) => body.entries.map((/** @type {any} */ e) => `${e.number}:${e.type}`).sort();

  await t.test('the released app and the browser read the stored kinds', async () => {
    for (const headers of [{ 'X-App-Api': '2' }, {}]) {
      const r = await call('/trash', headers);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(kinds(r.body), ['10333-1:set', '3001:teil', 'sw0001:figur']);
    }
  });

  await t.test('a client with API version 3 reads English kinds', async () => {
    const r = await call('/trash', { 'X-App-Api': '3' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(kinds(r.body), ['10333-1:set', '3001:part', 'sw0001:minifig']);
  });

  await t.test('the released app is told the sunset', async () => {
    const r = await call('/trash', { 'X-App-Api': '2' });
    assert.equal(r.headers.get('Deprecation'), `@${Date.parse('2026-12-12T00:00:00Z') / 1000}`);
    assert.equal(r.headers.get('Sunset'), new Date('2027-12-31T00:00:00Z').toUTCString());
  });

  await t.test('a current client and the browser get no Deprecation', async () => {
    for (const headers of [{ 'X-App-Api': '3' }, {}]) {
      const r = await call('/trash', headers);
      assert.equal(r.headers.get('Deprecation'), null);
      assert.equal(r.headers.get('Sunset'), null);
    }
  });

  await t.test("restoring answers in the client's kinds", async () => {
    const id = (await db.get(`SELECT id FROM trash WHERE user_id = $1 AND type = 'figur'`, [uid])).id;
    const r = await call(`/trash/${id}/restore`, { 'X-App-Api': '3' }, 'POST');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.type, 'minifig');
    assert.equal((await db.get(`SELECT count(*)::int AS n FROM trash WHERE id = $1`, [id])).n, 0, 'not restored');
  });
});
