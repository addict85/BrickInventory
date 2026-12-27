/**
 * Finance answers compute over the whole collection. The calls of one account wait for their turn, and when no
 * database connection becomes free in time the answer is a 503 that says when to ask again, not a fault.
 *
 * Counter-checks (each alone):
 *   A  the queue taken off GET /finance/overview (routes/api/finance.ts) → red: “beyond the waiting room …”
 *   B  every kind in one queue (key without the kind in queueForPage) → red: “… and holds up nothing else”
 *   C  noConnection() always false → red: “an exhausted pool …” (500)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { queueForPage, PAGE_QUEUE } = _req('src/http/accountLimit.js');

/** Every place and the waiting room of the account taken. @param {number} account @param {string} kind */
async function fill(account, kind) {
  const running = await Promise.all(Array.from({ length: PAGE_QUEUE.running }, () => queueForPage(account, kind)));
  const waiting = Array.from({ length: PAGE_QUEUE.waiting }, () => queueForPage(account, kind));
  return async () => {
    for (const free of running) free();
    for (const w of waiting) (await w)();
  };
}

test('finance calls of one account wait for their turn', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const uid = (
    await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [`fq${process.pid}`])
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const ask = async (/** @type {string} */ path) => {
    const r = await fetch(`${base}/api/v2/${path}`);
    return { status: r.status, retry: Number(r.headers.get('retry-after')), body: /** @type {any} */ (await r.json()) };
  };

  await t.test('beyond the waiting room an account is told to ask later, and holds up nothing else', async () => {
    const empty = await fill(uid, 'finances');
    for (const path of ['overview', 'curve', 'pnl', 'valuation', 'parts-valuation', 'minifigs-valuation']) {
      const r = await ask(`finance/${path}`);
      assert.equal(r.status, 429, path);
      assert.ok(r.retry > 0, path);
    }
    assert.equal((await ask('catalog/sets?page=1&page_size=1')).status, 200);
    await empty();
    assert.equal((await ask('finance/overview')).status, 200);
  });

  await t.test('an exhausted pool is a busy server, not a fault', async () => {
    const { pool } = db;
    const held = [];
    const before = pool.options.connectionTimeoutMillis;
    pool.options.connectionTimeoutMillis = 100;
    try {
      while (held.length < pool.options.max) held.push(await pool.connect());
      const r = await ask('finance/overview');
      assert.equal(r.status, 503, JSON.stringify(r.body));
      assert.equal(r.body.code, 'server_busy');
      assert.ok(r.retry > 0);
    } finally {
      pool.options.connectionTimeoutMillis = before;
      for (const c of held) c.release();
    }
    assert.equal((await ask('finance/overview')).status, 200);
  });
});
