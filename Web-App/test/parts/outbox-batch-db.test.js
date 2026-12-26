/**
 * POST /api/v2/outbox/batch runs each item as the single request it stands for: per item its own status and body,
 * its own Idempotency-Key (a repeated batch replays instead of acting twice, a key first sent alone is replayed
 * too), and only the outbox's routes are dispatched.
 *
 * Counter-checks (20.12.2026, written before the first run, still to be measured):
 *   A  runItem() calling the operation without idempotentItem() → red: “a repeated batch replays …” (quantity 4)
 *   B  idempotentItem() fingerprinting the batch's own path instead of the item's → red: “a key sent alone …”
 *      (idempotency_key_mismatch, 422)
 *   C  runItem() (src/idempotency/http/batch.ts) dispatching a contract route without an operation → red: “a route
 *      outside the outbox …” (a 500 instead of the 400)
 *   D  runItem() letting a thrown error escape (no capture) → red: “each item answers for itself” (the batch is a 500)
 *   E  (26.12.2026, measured) the route without claimMore() → red: “a batch costs as many units as it has items”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

test('the outbox batch', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `obx-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [name],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM idempotency WHERE user_id = $1', [uid]).catch(() => {});
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  testSources(t, {
    lookupPart: async () => /** @type {null} */ (null),
    bricklinkRequest: async () => ({ avg_price: '0', qty_avg_price: '0', total_quantity: '0' }),
  });
  const { base } = testServer(_req, { session: { userId: uid, username: name }, t });
  const batch = async (/** @type {unknown[]} */ items) => {
    const r = await fetch(`${base}/api/v2/outbox/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    return /** @type {{ key: string, status: number, body: any }[]} */ (body.results);
  };
  const quantities = async () => {
    const r = await fetch(`${base}/api/v2/parts/manual`);
    const body = await r.json();
    return Object.fromEntries(body.parts.map((/** @type {any} */ p) => [p.part_number, p.quantity]));
  };
  const add = {
    key: `obx-k1-${process.pid}`,
    method: 'POST',
    path: '/api/v2/parts',
    body: { part_number: 'obx3001', part_name: 'Probe', quantity: 2 },
  };
  const items = [
    add,
    { key: `obx-k2-${process.pid}`, method: 'DELETE', path: '/api/v2/parts/obx9999/9999' },
    { key: `obx-k3-${process.pid}`, method: 'POST', path: '/api/v2/sets/10305-1/move', body: {} },
  ];

  let first = /** @type {{ key: string, status: number, body: any }[]} */ ([]);
  await t.test('each item answers for itself, in the order sent', async () => {
    first = await batch(items);
    assert.deepEqual(
      first.map(r => [r.key, r.status]),
      [
        [add.key, 200],
        [items[1]?.key, 404],
        [items[2]?.key, 400],
      ],
    );
    assert.equal(first[0]?.body.success, true);
    assert.equal(first[1]?.body.code, 'part_not_manual');
    assert.deepEqual(await quantities(), { obx3001: 2 });
  });

  await t.test('a repeated batch replays instead of acting twice', async () => {
    const again = await batch([add]);
    assert.equal(again[0]?.status, 200);
    assert.deepEqual(again[0]?.body, first[0]?.body);
    assert.deepEqual(await quantities(), { obx3001: 2 });
  });

  await t.test('a key sent alone before is replayed in a batch', async () => {
    const alone = {
      key: `obx-k4-${process.pid}`,
      method: 'POST',
      path: '/api/v2/parts',
      body: { part_number: 'obx3002', part_name: 'Probe', quantity: 1 },
    };
    const r = await fetch(`${base}/api/v2/parts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': alone.key },
      body: JSON.stringify(alone.body),
    });
    assert.equal(r.status, 200);
    const replayed = await batch([alone]);
    assert.equal(replayed[0]?.status, 200, JSON.stringify(replayed[0]?.body));
    assert.deepEqual(await quantities(), { obx3001: 2, obx3002: 1 });
  });

  await t.test('a batch costs as many units as it has items', async () => {
    const send = (/** @type {number} */ n) =>
      fetch(`${base}/api/v2/outbox/batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          items: Array.from({ length: n }, (_, i) => ({
            key: `obx-cost-${process.pid}-${i}`,
            method: 'DELETE',
            path: '/api/v2/parts/obx9999/9999',
          })),
        }),
      });
    await db.run('DELETE FROM api_budget WHERE user_id = $1', [uid]);
    const { BUDGET } = _req('src/http/apiThrottle.js');
    const r = await send(50);
    assert.equal(r.status, 200);
    // One at the entrance, 49 once the body is read.
    assert.equal(r.headers.get('ratelimit-remaining'), String(BUDGET - 50));
    // The rest does not cover the batch: refused as a whole, with the time to wait.
    await db.run('UPDATE api_budget SET units = $2 WHERE user_id = $1', [uid, BUDGET - 10]);
    const refused = await send(50);
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    await db.run('DELETE FROM api_budget WHERE user_id = $1', [uid]);
  });

  await t.test('a route outside the outbox is refused, never dispatched', async () => {
    const r = await batch([{ key: `obx-k5-${process.pid}`, method: 'DELETE', path: '/api/v2/sets/10305-1' }]);
    assert.equal(r[0]?.status, 400);
    assert.equal(r[0]?.body.code, 'input_invalid');
  });
});
