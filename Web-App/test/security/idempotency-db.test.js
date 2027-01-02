/**
 * Idempotency-Key: the repetition of a writing request gets the
 * stored response and has no second effect. Checked on the real server
 * (login, middleware order, route) and on the service (running,
 * server error, cleanup).
 *
 * Counter-checks (measured 31.10.2026):
 *   A  app.use('/api/v2', idempotency) deleted in server.ts → red:
 *      “repetition does not act twice" (quantity 4 instead of 3), no replay header
 *   B  in begin() the fingerprint comparison removed → red:
 *      “different content under the same key" (200 instead of 422)
 *   C  end() also remembers 5xx → red: “a server error releases the key, a 4xx is remembered”
 *   D  cleanupIdempotency without deadline (delete everything) → red: the fresh entry is missing
 *   E  EXPIRY_HOURS back to 24 → red: “the server keeps keys as long as shared/ promises”; cleanup
 *      with EXPIRY_HOURS - 2 → red: “a key within the deadline survives the cleanup”
 *   F  the middleware lets an upload with a key through → red: “an upload under a key is refused” (as a patch)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const { sleep } = require('../helpers/time');
const { freePort } = require('../helpers/server');

test('Idempotency-Key', { concurrency: 1, timeout: 180_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  /** @param {string} name */
  const account = async name => {
    await db.run('DELETE FROM users WHERE username = $1', [name]);
    const id = (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified)
                              VALUES ($1, 'x', true, true) RETURNING id`,
        [name],
      )
    ).id;
    await db.run(`INSERT INTO parts (user_id, part_number, color_id, source) VALUES ($1, '3001id', 5, 'manual')`, [id]);
    await db.run(
      `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity) VALUES ($1, '3001id', 5, 2)`,
      [id],
    );
    return { id, token: await _req('src/account/deviceAuth/deviceToken.js').createToken(id, 'Idempotenz-Probe') };
  };
  const a = await account(`idem_a_${process.pid}`),
    b = await account(`idem_b_${process.pid}`);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[a.id, b.id]]);
    await db.pool.end().catch(() => {});
  });

  const port = await freePort();
  const srv = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DATABASE_URL: URL_DB,
      SESSION_SECRET: 'idempotency-test-geheimnis-lang-genug-1234',
      PORT: String(port),
      TRUST_PROXY: 'false',
    },
  });
  let log = '';
  srv.stdout.on('data', d => {
    log += d;
  });
  srv.stderr.on('data', d => {
    log += d;
  });
  t.after(async () => {
    srv.kill('SIGTERM');
    for (let i = 0; i < 40 && srv.exitCode === null && srv.signalCode === null; i++) await sleep(100);
    if (srv.exitCode === null && srv.signalCode === null) srv.kill('SIGKILL');
  });
  for (
    let i = 0;
    i < 240 && (await fetch(`http://127.0.0.1:${port}/api/v2/health`).catch(() => /** @type {null} */ (null))) === null;
    i++
  )
    await sleep(250);

  /**
   * @param {{ id: any; token: any; }} who
   * @param {string | null} key
   * @param {{ quantity_delta: number; }} body
   */
  const put = async (who, key, body) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/v2/parts/3001id/5`, {
      method: 'PUT',
      body: JSON.stringify(body),
      headers: {
        authorization: `Bearer ${who.token}`,
        'content-type': 'application/json',
        ...(key ? { 'idempotency-key': key } : {}),
      },
    });
    return { status: r.status, replay: r.headers.get('idempotent-replay'), body: await r.json() };
  };
  await t.test('an upload under a key is refused before anything is stored', async () => {
    const fd = new FormData();
    fd.append('file', new Blob(['set_number\n10294-1\n'], { type: 'text/csv' }), 'x.csv');
    const r = await fetch(`http://127.0.0.1:${port}/api/v2/sets/import/csv?check=1`, {
      method: 'POST',
      body: fd,
      headers: { authorization: `Bearer ${a.token}`, 'idempotency-key': 'upload-1' },
    });
    const body = await r.json();
    assert.deepEqual([r.status, body.code], [400, 'idempotency_key_upload'], JSON.stringify(body));
    assert.equal(
      await db.get(`SELECT 1 AS there FROM idempotency WHERE user_id = $1 AND key = 'upload-1'`, [a.id]),
      undefined,
    );
  });

  /** @param {{ id: any; token: any; }} who */
  const quantity = async who =>
    Number(
      (
        await db.get(
          "SELECT COALESCE(SUM(quantity),0)::int q FROM part_acquisitions WHERE user_id=$1 AND part_number='3001id'",
          [who.id],
        )
      ).q,
    );

  await t.test('a repetition does not act twice and delivers the same response', async () => {
    const erst = await put(a, 'k-1', { quantity_delta: 1 });
    const { version } = erst.body;
    assert.deepEqual(
      erst,
      { status: 200, replay: null, body: { success: true, quantity: 3, version } },
      log.slice(-2000),
    );
    const again = await put(a, 'k-1', { quantity_delta: 1 });
    assert.deepEqual(again, { status: 200, replay: 'true', body: { success: true, quantity: 3, version } });
    assert.equal(await quantity(a), 3);
  });

  await t.test('the key applies per account', async () => {
    const { body } = await put(b, 'k-1', { quantity_delta: 1 });
    assert.deepEqual(body, { success: true, quantity: 3, version: body.version });
    assert.equal(await quantity(b), 3);
  });

  await t.test('different content under the same key is rejected', async () => {
    const r = await put(a, 'k-1', { quantity_delta: 5 });
    assert.equal(r.status, 422);
    assert.equal(r.body.code, 'idempotency_key_mismatch');
    assert.equal(await quantity(a), 3);
  });

  await t.test('an invalid key is rejected, without a key every request acts', async () => {
    assert.equal((await put(a, 'mit leerzeichen', { quantity_delta: 1 })).status, 400);
    await put(a, null, { quantity_delta: 1 });
    await put(a, null, { quantity_delta: 1 });
    assert.equal(await quantity(a), 5);
  });

  const serviceFn = _req('src/idempotency/service.js');
  const fingerprint = serviceFn.fingerprint('PUT', '/x', { y: 1 });

  await t.test('a running first request: the repetition waits', async () => {
    assert.deepEqual(await serviceFn.begin(a.id, 'k-lauf', fingerprint), { kind: 'new' });
    assert.deepEqual(await serviceFn.begin(a.id, 'k-lauf', fingerprint), { kind: 'running' });
  });

  await t.test('a server error releases the key, a 4xx is remembered', async () => {
    await serviceFn.end(a.id, 'k-lauf', 500, '{"success":false}');
    assert.deepEqual(await serviceFn.begin(a.id, 'k-lauf', fingerprint), { kind: 'new' });
    await serviceFn.end(a.id, 'k-lauf', 404, '{"success":false}');
    assert.deepEqual(await serviceFn.begin(a.id, 'k-lauf', fingerprint), {
      kind: 'replay',
      status: 404,
      response: '{"success":false}',
    });
  });

  await t.test('cleanup only takes what is older than the deadline', async () => {
    const shared = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'shared', 'idempotency.json'), 'utf8'));
    assert.equal(serviceFn.EXPIRY_HOURS, shared.keyExpiryHours, 'the server keeps keys as long as shared/ promises');
    /** @param {number} hours */
    const age = hours =>
      db.run(
        `UPDATE idempotency SET created_at = NOW() - make_interval(hours => $2)
                   WHERE user_id = $1 AND key = 'k-1'`,
        [a.id, hours],
      );
    await age(serviceFn.EXPIRY_HOURS - 1);
    await serviceFn.cleanupIdempotency();
    assert.ok(
      await db.get(`SELECT 1 FROM idempotency WHERE user_id = $1 AND key = 'k-1'`, [a.id]),
      'a key within the deadline survives the cleanup',
    );
    await db.run(
      `UPDATE idempotency SET created_at = NOW() - make_interval(hours => $2)
                   WHERE user_id = $1 AND key = 'k-1'`,
      [a.id, serviceFn.EXPIRY_HOURS + 1],
    );
    assert.ok((await serviceFn.cleanupIdempotency()) >= 1);
    const remaining = (await db.all('SELECT key FROM idempotency WHERE user_id = $1 ORDER BY 1', [a.id])).map(
      r => r.key,
    );
    assert.deepEqual(remaining, ['k-lauf']);
  });
});
