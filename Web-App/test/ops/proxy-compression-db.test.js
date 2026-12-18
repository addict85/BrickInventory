/**
 * Behind Caddy the proxy compresses API responses (Caddyfile, `encode zstd gzip`) and tells the app so
 * with X-Proxy-Encodes: the app then sends them as they are and keeps its event loop for requests. On a
 * bare port, without the header, the app still compresses itself.
 *
 * Counter-checks (18.12.2026, each alone):
 *   A  the check of x-proxy-encodes in the compression filter (startup/app.ts) removed → red: “behind
 *      the proxy …” (gzip)
 *   B  the filter returns false for everything → red: “on a bare port …” (no gzip)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer, portOf } = require('../helpers/server');
const { holdsSet } = require('../helpers/inventory');

test('compression on the app or on the proxy', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const NAME = `pc-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  // Enough sets that the list is above the 1 KB below which nobody compresses.
  for (let i = 0; i < 30; i++) await holdsSet(db, uid, `pc${process.pid}n${i}-1`, 1);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { srv } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  /** @param {Record<string, string>} headers @returns {Promise<{ status?: number, encoding?: string, bytes: number }>} */
  const get = headers =>
    new Promise((resolve, reject) => {
      http
        .get({ port: portOf(srv), path: '/api/v2/sets?page=1&page_size=60', headers }, res => {
          let bytes = 0;
          res.on('data', c => {
            bytes += c.length;
          });
          res.on('end', () => resolve({ status: res.statusCode, encoding: res.headers['content-encoding'], bytes }));
        })
        .on('error', reject);
    });

  await t.test('on a bare port the app compresses', async () => {
    const r = await get({ host: 'localhost', 'accept-encoding': 'gzip' });
    assert.equal(r.status, 200);
    assert.equal(r.encoding, 'gzip');
  });

  await t.test('behind the proxy the app sends the JSON as it is', async () => {
    const r = await get({ host: 'localhost', 'accept-encoding': 'gzip', 'x-proxy-encodes': '1' });
    assert.equal(r.status, 200);
    assert.equal(r.encoding, undefined);
    assert.ok(r.bytes > 1024, `only ${r.bytes} bytes: the data must be above the threshold`);
  });
});
