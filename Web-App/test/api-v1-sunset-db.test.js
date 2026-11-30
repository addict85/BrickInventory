/**
 * Sunset of /api/v1, step one: every v1 response and the two old image proxy addresses say they are
 * deprecated (Deprecation, Sunset, Link to the v2 successor), v2 does not; each such call is counted
 * per route and kind of client, written to api_v1_calls and shown to the admin in GET
 * /api/v2/admin/jobs (v1_calls), so the owner sees when removing v1 strands nobody. Runs the real
 * app (testServer) against the database.
 *
 * Counter-checks (measured 29.11.2026, each on its own):
 *   A  in apiV1Alias the OLD_IMAGE_PROXY branch removed → red: “the old image proxy addresses are
 *      deprecated …” (no Deprecation header on /api/v1/img-proxy) and “… counted …” (no proxy row)
 *   B  countV1Call() in deprecated() removed → red: “v1 calls are counted per route and client”
 *      (no rows after the flush)
 *   C  clientKind() ignores X-App-Api → red: the same test (client 'app' instead of 'app:2') and
 *      “client kinds come from a small fixed list”
 *   D  in flushV1Calls() the restore in .catch removed → red: “a failed write keeps the counts …”
 *   E  in jobMonitor() the v1_calls field removed → red: “the admin sees the v1 calls …”
 *   F  addV1Calls() overwrites instead of adding (count = EXCLUDED.count) → red: “… two flushes add up”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testAccess } = require('./helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('./helpers/db');
const { testServer } = require('./helpers/server');
const { adminWithFactor } = require('./helpers/admin');
const usage = _req('src/infra/apiV1Usage.js');
const db = testData();

const ANDROID = { 'X-App-Api': '2', 'User-Agent': 'okhttp/4.12.0' };
const BROWSER = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' };

test('sunset of /api/v1', { concurrency: 1 }, async t => {
  try {
    await db.initSchemaOnce();
  } catch (e) {
    noDb(t, e);
    return;
  }
  const NAME = `v1sunset_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_admin, is_active) VALUES ($1,'x',true,true) RETURNING id`,
      [NAME],
    )
  ).id;
  await db.run('DELETE FROM api_v1_calls');
  t.after(async () => {
    await usage.stopV1Usage();
    await db.run('DELETE FROM api_v1_calls');
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await testAccess()
      .notification.close()
      .catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await adminWithFactor(_req, uid);
  const { base } = testServer(_req, { session: { userId: uid, username: NAME, isAdmin: true }, t });
  const get = (/** @type {string} */ path, headers = {}) => fetch(base + path, { headers });
  const rows = () =>
    db
      .all('SELECT route, client, count FROM api_v1_calls ORDER BY route, client')
      .then(r => r.map(x => `${x.route} | ${x.client} | ${x.count}`));
  // The server writes with its own pool (server.ts); the test writes when it asks to, not per minute.
  usage.v1UsageToDatabase(testAccess().pool, () => {});
  await usage.flushV1Calls();
  await db.run('DELETE FROM api_v1_calls');

  await t.test('the old image proxy addresses are deprecated, the v2 one is not', async () => {
    // A refused address answers without leaving the machine; the headers come before the proxy.
    const q = '?url=x';
    for (const old of ['/api/v1/img-proxy', '/api/img-proxy']) {
      const r = await get(old + q, ANDROID);
      assert.equal(r.headers.get('deprecation'), 'true', `${old} is not marked deprecated`);
      assert.equal(r.headers.get('sunset'), 'Wed, 30 Jun 2027 00:00:00 GMT');
      assert.equal(r.headers.get('link'), '</api/v2/img-proxy>; rel="successor-version"');
    }
    const fresh = await get(`/api/v2/img-proxy${q}`, ANDROID);
    assert.notEqual(fresh.status, 404, 'the v2 image proxy is not registered');
    assert.equal(fresh.headers.get('deprecation'), null);
    assert.equal(fresh.headers.get('sunset'), null);
    await usage.flushV1Calls();
    await db.run('DELETE FROM api_v1_calls');
  });

  await t.test('v1 calls are counted per route and client, two flushes add up', async () => {
    await get('/api/v1/einrichtung/stand', ANDROID);
    await get('/api/v1/einrichtung/stand', ANDROID);
    await get('/api/v1/einrichtung/stand', BROWSER);
    await get('/api/v1/img-proxy?url=x', { 'User-Agent': 'okhttp/3.14.9' });
    await get('/api/v1/gibt-es-nicht', { 'User-Agent': 'curl/8.5.0' });
    await get('/api/v2/setup/state', ANDROID);
    await usage.flushV1Calls();
    await get('/api/v1/einrichtung/stand', ANDROID);
    await usage.flushV1Calls();
    assert.deepEqual(await rows(), [
      'GET /api/v1/einrichtung/stand | app:2 | 3',
      'GET /api/v1/einrichtung/stand | browser | 1',
      'GET /api/v1/img-proxy | app | 1',
      'GET /api/v1/… | script | 1',
    ]);
  });

  await t.test('a failed write keeps the counts for the next round', async () => {
    const reported = [];
    usage.v1UsageToDatabase({ query: () => Promise.reject(new Error('connection lost')) }, e => reported.push(e));
    await get('/api/v1/einrichtung/stand', BROWSER);
    await usage.flushV1Calls();
    assert.match(String(reported[0]), /connection lost/, 'the failed write is not reported');
    usage.v1UsageToDatabase(testAccess().pool, () => {});
    await usage.flushV1Calls();
    assert.ok(
      (await rows()).includes('GET /api/v1/einrichtung/stand | browser | 2'),
      `the count of the failed round is lost: ${await rows()}`,
    );
  });

  await t.test('the admin sees the v1 calls of the last 30 days', async () => {
    await db.run(
      `INSERT INTO api_v1_calls (day, route, client, count) VALUES
         (CURRENT_DATE - 45, 'GET /api/v1/sets', 'app', 7),
         (CURRENT_DATE - 3, 'GET /api/v1/sets', 'app', 5)`,
    );
    const r = await get('/api/v2/admin/jobs');
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    const v = body.v1_calls;
    assert.ok(v, 'v1_calls missing in /api/v2/admin/jobs');
    assert.equal(v.days, 30);
    assert.equal(v.sunset, '2027-06-30');
    const today = (await db.get(`SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS d`)).d;
    const sets = v.rows.find(x => x.route === 'GET /api/v1/sets');
    assert.equal(sets?.calls, 5, 'only the last 30 days count');
    assert.deepEqual(
      v.rows.find(x => x.client === 'app:2'),
      { route: 'GET /api/v1/einrichtung/stand', client: 'app:2', calls: 3, last_day: today },
    );
    assert.equal(
      v.total,
      v.rows.reduce((n, x) => n + x.calls, 0),
    );
    assert.ok(v.total >= 11, JSON.stringify(v));
  });
});

test('client kinds come from a small fixed list', () => {
  assert.equal(usage.clientKind('2', 'okhttp/4.12.0'), 'app:2');
  assert.equal(usage.clientKind('<script>', 'okhttp/4.12.0'), 'app', 'a strange header is not stored');
  assert.equal(usage.clientKind(undefined, 'okhttp/4.12.0'), 'app');
  assert.equal(usage.clientKind(undefined, 'Mozilla/5.0 (Android 14)'), 'browser');
  assert.equal(usage.clientKind(undefined, 'python-requests/2.31'), 'script');
  assert.equal(usage.clientKind(undefined, 'Some/1.0'), 'other');
  assert.equal(usage.clientKind(undefined, undefined), 'unknown');
});
