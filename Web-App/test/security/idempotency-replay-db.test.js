/**
 * The app's offline outbox (Android-App/docs/outbox.md) sends an edit again with the same
 * Idempotency-Key when the answer got lost. End to end through the app the tests build
 * (testServer, the same buildApp as server.ts): the replay returns the stored answer and the
 * stock changes once.
 *
 * Counter-check: `app.use('/api/v2', idempotency(d.idempotency))` removed in startup/app.ts → red
 * “the replay acts once” (quantity 4 instead of 3, no replay header).
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();

test('the replay acts once', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `idem_replay_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const { id } = await db.get(
    `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
    [name],
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [id]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`INSERT INTO parts (user_id, part_number, color_id, source) VALUES ($1, '3001rp', 5, 'manual')`, [id]);
  await db.run(`INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity) VALUES ($1, '3001rp', 5, 2)`, [
    id,
  ]);
  const token = await _req('src/account/deviceAuth/deviceToken.js').createToken(id, 'replay probe');
  const { base } = testServer(_req, { t });
  const send = async () => {
    const r = await fetch(`${base}/api/v2/parts/3001rp/5`, {
      method: 'PUT',
      body: JSON.stringify({ quantity_delta: 1 }),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'outbox-1' },
    });
    return { status: r.status, replay: r.headers.get('idempotent-replay'), body: await r.json() };
  };

  const first = await send();
  const again = await send();
  const { q } = await db.get(
    `SELECT COALESCE(SUM(quantity), 0)::int q FROM part_acquisitions WHERE user_id = $1 AND part_number = '3001rp'`,
    [id],
  );
  const { version } = first.body;
  assert.match(version, /^\d+$/);
  assert.deepEqual(first, { status: 200, replay: null, body: { success: true, quantity: 3, version } });
  assert.deepEqual(
    again,
    { status: 200, replay: 'true', body: { success: true, quantity: 3, version } },
    'the stored answer',
  );
  assert.equal(q, 3, 'the replay changed the stock a second time');
});
