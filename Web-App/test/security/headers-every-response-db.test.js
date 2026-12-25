/**
 * Every kind of response carries the security headers, not just the API: JSON of a route, a static
 * file, a file under /data, the image proxy, an error answer of the error handler, 404 (API and file),
 * 421 of the host filter. Behind a trusted proxy that says https, HSTS as well; without it none.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   C  Cross-Origin-Resource-Policy dropped from securityHeaders() → red: the same test for every row
 * Counter-checks (planned, verify in test phase):
 *   A  securityHeaders() moved below the static files in startup/app.ts → red: “… every kind of response”
 *      (manifest without CSP/COOP)
 *   B  securityHeaders() moved below onlyOwnHost() → red: the same test (421 without headers)
 *   D  the HSTS condition `req.secure` replaced by true → red: “without https from the proxy no HSTS”
 *   E  the no-store middleware for /api in startup/app.ts removed → red: “… every kind of response” (API JSON:
 *      cache-control)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, a built frontend (dist/public).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer, portOf } = require('../helpers/server');
const { setConfig } = _req('src/infra/config.js');
const { DATA_DIR } = _req('src/infra/appPaths.js');
const db = S.testData();

/** @typedef {{ status: number | undefined, headers: import('node:http').IncomingHttpHeaders }} Answer */

test('security headers on every kind of response', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `hdr_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name])).id;
  const upload = path.join(DATA_DIR, 'uploads', String(uid));
  fs.mkdirSync(upload, { recursive: true });
  fs.writeFileSync(path.join(upload, 'rechnung.pdf'), '%PDF-1.4\n');
  // Only in operation does Express believe X-Forwarded-Proto (from loopback, TRUST_PROXY empty).
  setConfig({ operation: true });
  t.after(async () => {
    setConfig(null);
    fs.rmSync(upload, { recursive: true, force: true });
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { srv } = testServer(_req, { session: { userId: uid, username: name }, t });
  const port = portOf(srv);

  /** @param {string} method @param {string} target @param {Record<string, string>} [headers] @param {string} [body]
   * @returns {Promise<Answer>} */
  const ask = (method, target, headers = {}, body) =>
    new Promise((done, fail) => {
      const r = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: target,
          setHost: false,
          headers: { host: `localhost:${port}`, 'x-forwarded-proto': 'https', ...headers },
        },
        res => {
          res.resume();
          res.on('end', () => done({ status: res.statusCode, headers: res.headers }));
        },
      );
      r.on('error', fail);
      r.end(body);
    });

  /** @type {Record<string, () => Promise<Answer>>} */
  const kinds = {
    'API JSON': () => ask('GET', '/api/v2/sets'),
    'API secrets': () => ask('GET', '/api/v2/vouchers'),
    'static file': () => ask('GET', '/manifest.webmanifest'),
    '/data file': () => ask('GET', `/data/uploads/${uid}/rechnung.pdf`),
    'image proxy': () => ask('GET', `/api/v2/img-proxy?url=${encodeURIComponent('ftp://example.org/x.png')}`),
    'error answer': () =>
      ask(
        'POST',
        '/api/v2/storage/locations',
        { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
        '{',
      ),
    '404 API': () => ask('GET', '/api/v2/does-not-exist'),
    '404 file': () => ask('GET', '/missing-file.js'),
    '421 foreign host': () => ask('GET', '/api/v2/auth/me', { host: 'boese.example' }),
  };
  /** @type {Record<string, number | undefined>} */
  const expected = {
    'API JSON': 200,
    'API secrets': 200,
    'static file': 200,
    '/data file': 200,
    'error answer': 400,
    '404 API': 404,
    '404 file': 404,
    '421 foreign host': 421,
  };

  /** Answers that carry an account's data: never in a shared cache. A pure read of the collection may be
   * kept by the browser if it asks again each time (src/http/cachePolicy.ts); secrets are never stored. */
  const PRIVATE = new Set(['API JSON', 'API secrets', '/data file', '404 API']);
  const NEVER_STORED = new Set(['API secrets', '/data file', '404 API']);
  /** @param {string} kind @param {string} value */
  const cacheOk = (kind, value) =>
    !PRIVATE.has(kind) ||
    /no-store/.test(value) ||
    (!NEVER_STORED.has(kind) && /\bprivate\b/.test(value) && /\bno-cache\b/.test(value));

  await t.test('every kind of response', async () => {
    /** @type {string[]} */
    const missing = [];
    for (const [kind, get] of Object.entries(kinds)) {
      const { status, headers: h } = await get();
      if (expected[kind] !== undefined && status !== expected[kind]) missing.push(`${kind}: status ${status}`);
      const checks = {
        'content-security-policy': /default-src '(self|none)'/.test(String(h['content-security-policy'] ?? '')),
        'strict-transport-security': h['strict-transport-security'] === 'max-age=31536000',
        'x-content-type-options': h['x-content-type-options'] === 'nosniff',
        'cross-origin-opener-policy': h['cross-origin-opener-policy'] === 'same-origin',
        'cross-origin-resource-policy': h['cross-origin-resource-policy'] === 'same-origin',
        'referrer-policy': ['same-origin', 'no-referrer'].includes(String(h['referrer-policy'])),
        // Account data never lands in a shared or disk cache.
        'cache-control': cacheOk(kind, String(h['cache-control'] ?? '')),
      };
      for (const [header, ok] of Object.entries(checks)) if (!ok) missing.push(`${kind} (${status}): ${header}`);
    }
    assert.deepEqual(missing, []);
  });

  await t.test('without https from the proxy no HSTS, the rest stays', async () => {
    const { headers: h } = await ask('GET', '/api/v2/sets', { 'x-forwarded-proto': 'http' });
    assert.equal(h['strict-transport-security'], undefined);
    assert.equal(h['x-content-type-options'], 'nosniff');
  });
});
