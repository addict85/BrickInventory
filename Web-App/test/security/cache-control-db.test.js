/**
 * Conditional requests on API reads: a pure read of the account's data answers `private, no-cache` with an
 * ETag, and the same ETag in If-None-Match gets a 304 without a body. Answers with tokens, vouchers,
 * sessions or settings stay `no-store` and carry no ETag, so no browser keeps them on disk.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  revalidates() returns true for every GET → red: “tokens, vouchers … stay no-store”
 * Counter-checks (planned, verify in test phase):
 *   B  the Cache-Control line in contractRouter removed (only the ETag) → red: “a pure read …”
 *   C  answerConditionally() not called for revalidating routes → red: “the same ETag gets a 304”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet, catalogSet } = require('../helpers/inventory');

const READS = ['/api/v2/sets?page_size=20', '/api/v2/parts/stats', '/api/v2/finance/valuation', '/api/v2/catalog/meta'];
const NEVER_STORED = [
  '/api/v2/vouchers',
  '/api/v2/settings/tokens',
  '/api/v2/settings/sessions',
  '/api/v2/settings',
  '/api/v2/auth/me',
  '/api/v2/auth/passkeys',
  '/api/v2/shares',
];

test('API reads revalidate, secrets are never stored', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const NAME = `cc-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [NAME],
    )
  ).id;
  const sn = `cc${process.pid}-1`;
  await catalogSet(db, sn, { name: 'Cache', year: 2024 });
  await holdsSet(db, uid, sn, 1, { price: 12 });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });

  await t.test('a pure read answers private, no-cache with an ETag; the same ETag gets a 304', async () => {
    for (const path of READS) {
      const first = await fetch(`${base}${path}`);
      await first.arrayBuffer();
      assert.equal(first.status, 200, path);
      assert.equal(first.headers.get('cache-control'), 'private, no-cache', path);
      const tag = first.headers.get('etag');
      assert.ok(tag, `${path}: ETag`);
      const again = await fetch(`${base}${path}`, { headers: { 'If-None-Match': /** @type {string} */ (tag) } });
      assert.equal(again.status, 304, path);
      assert.equal((await again.arrayBuffer()).byteLength, 0, `${path}: no body`);
    }
  });

  await t.test('a changed collection gets a new body, not a 304', async () => {
    const first = await fetch(`${base}/api/v2/sets?page_size=20`);
    await first.arrayBuffer();
    await holdsSet(db, uid, sn, 1, { price: 13, addedAt: '2026-01-02T10:00:00Z', anywayIfPresent: true });
    const again = await fetch(`${base}/api/v2/sets?page_size=20`, {
      headers: { 'If-None-Match': /** @type {string} */ (first.headers.get('etag')) },
    });
    await again.arrayBuffer();
    assert.equal(again.status, 200);
  });

  await t.test('tokens, vouchers, sessions and settings stay no-store without an ETag', async () => {
    for (const path of NEVER_STORED) {
      const r = await fetch(`${base}${path}`);
      await r.arrayBuffer();
      assert.equal(r.headers.get('cache-control'), 'no-store', `${path} (${r.status})`);
      assert.equal(r.headers.get('etag'), null, path);
    }
  });
});
