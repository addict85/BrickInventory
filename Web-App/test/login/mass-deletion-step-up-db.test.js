/**
 * Everything the trash deletes for good — one entry, the whole trash, the whole collection into it and then
 * out — can only be undone from a backup, so session and app token alike need a fresh step-up proof.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  guardFinalDeletion() in routes/api/trash.ts replaced by stepUpNotNeeded() → red: “a session clears the
 *      collection only with the password”, “… empties the trash only with the password” and every app case
 *   B  the app-token exemption of before restored (isAppToken() → stepUpNotNeeded) → red: “an app token
 *      needs the proof as well”
 *   C  DELETE /api/v2/trash/:id without guardFinalDeletion() → red: “one entry goes for good only with the
 *      password” (contractRouter also refuses a success that decided nothing: 500 instead of 400)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet } = require('../helpers/inventory');
const db = testData();
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Massen-Passwort-1';

test('mass deletion needs the step-up', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `massdel_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
       VALUES ($1, $2, $3, true, true) RETURNING id`,
      [NAME, `${NAME}@example.org`, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const session = testServer(_req, { session: { userId: uid, username: NAME }, t }).base;
  const anonymous = testServer(_req, { t }).base;
  /** @param {string} base @param {string} method @param {string} url @param {object} [body] @param {string | null} [token] */
  const call = async (base, method, url, body = {}, token = null) => {
    const r = await fetch(`${base}/api/v2${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  /** @param {{ status: number, body: Record<string, any> }} r */
  const refused = r => {
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.step_up, 'password', JSON.stringify(r.body));
  };
  const sets = async () => (await db.get('SELECT count(*)::int AS n FROM sets WHERE user_id = $1', [uid])).n;
  const inTrash = async () => (await call(session, 'GET', '/trash')).body.entries.length;

  await t.test('a session clears the collection only with the password', async () => {
    await holdsSet(db, uid, '75192-1', 1);
    refused(await call(session, 'DELETE', '/inventory'));
    refused(await call(session, 'DELETE', '/inventory', { password: 'falsch-falsch' }));
    assert.equal(await sets(), 1, 'nothing was deleted');
    const r = await call(session, 'DELETE', '/inventory', { password: PASS });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await sets(), 0);
    assert.ok((await inTrash()) > 0, 'the set lies in the trash');
  });

  await t.test('a session empties the trash only with the password', async () => {
    refused(await call(session, 'DELETE', '/trash'));
    assert.ok((await inTrash()) > 0, 'nothing was removed');
    const r = await call(session, 'DELETE', '/trash', { password: PASS });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.removed > 0, JSON.stringify(r.body));
    assert.equal(await inTrash(), 0);
  });

  await t.test('one entry goes for good only with the password', async () => {
    await holdsSet(db, uid, '10030-1', 1);
    assert.equal((await call(session, 'DELETE', '/sets/10030-1')).status, 200);
    const [entry] = (await call(session, 'GET', '/trash')).body.entries;
    assert.ok(entry, 'the set lies in the trash');
    refused(await call(session, 'DELETE', `/trash/${entry.id}`));
    assert.equal(await inTrash(), 1, 'nothing was removed');
    const r = await call(session, 'DELETE', `/trash/${entry.id}`, { password: PASS });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await inTrash(), 0);
  });

  const login = await call(anonymous, 'POST', '/auth/login', { username: NAME, password: PASS, label: 'Probe' });
  const token = login.body.token;

  await t.test('an app token needs the proof as well', async () => {
    assert.ok(token, JSON.stringify(login.body));
    await holdsSet(db, uid, '10001-1', 1);
    refused(await call(anonymous, 'DELETE', '/inventory', {}, token));
    assert.equal(await sets(), 1, 'nothing was deleted');
    assert.equal((await call(anonymous, 'DELETE', '/inventory', { password: PASS }, token)).status, 200);
    assert.equal(await sets(), 0);
    const [entry] = (await call(session, 'GET', '/trash')).body.entries;
    refused(await call(anonymous, 'DELETE', `/trash/${entry.id}`, {}, token));
    refused(await call(anonymous, 'DELETE', '/trash', {}, token));
    assert.ok((await inTrash()) > 0, 'nothing was removed');
    const r = await call(anonymous, 'DELETE', '/trash', { password: PASS }, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await inTrash(), 0);
  });
});
