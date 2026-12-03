/**
 * The SPA catch-all of startup/app.ts also matches the bare root, which the Express 5 pattern syntax
 * would have silently cost.
 *
 * Counter-check (seen red): the catch-all back to '/*splat' → red, 404 on `/`.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('./helpers/db');
const { testServer } = require('./helpers/server');
const db = testData();

test('the start page is reachable with and without a path', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  t.after(() => db.pool.end().catch(() => {}));
  const { base } = testServer(_req, { t });
  for (const p of ['/', '/start', '/deep/inside', '/reset-password']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, `${p}: ${r.status}`);
    assert.match(r.headers.get('content-type') ?? '', /text\/html/, p);
  }
});
