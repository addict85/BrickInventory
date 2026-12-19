/**
 * API v1 is gone: server and app are always installed together, so no client needs the old
 * addresses. A former v1 path, the old image proxy addresses and an unversioned alias answer
 * like any unknown API path, while the v2 address of the same route is still there. Runs on
 * the real app chain (startup/app.ts via testServer).
 *
 * Counter-checks (measured 30.11.2026, each on its own):
 *   A  in startup/app.ts a v1 mount re-added in front of onlyOwnHost (rewriting `/api/v1/…` to
 *      `/api/v2/…`) → red: “a former v1 path answers 404 …” (/api/v1/health/live answered 200) and
 *      “the old image proxy addresses answer 404” (/api/v1/img-proxy answered 401)
 *   B  in routes/imgProxy.ts `app.get('/api/img-proxy', …)` re-added → red: “the old image proxy
 *      addresses answer 404” (/api/img-proxy answered 401 like the v2 address)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
test.after(() =>
  testData()
    .pool.end()
    .catch(() => {}),
);

const IMAGE = 'url=https%3A%2F%2Fcdn.rebrickable.com%2Fmedia%2Fsets%2F10305-1.jpg';

/** Status, body and the headers the former alias set, for one request.
 * @param {string} base
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body]
 */
async function ask(base, method, path, body) {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', 'accept-language': 'en' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // An image or an empty body: only the status counts.
  }
  return { status: r.status, json, deprecation: r.headers.get('deprecation'), sunset: r.headers.get('sunset') };
}

test('API v1 is removed', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { base } = testServer(_req, { t });

  await t.test('a former v1 path answers 404 like an unknown API path, its v2 path does not', async () => {
    const live = await ask(base, 'GET', '/api/v2/health/live');
    assert.equal(live.status, 200, 'the v2 counterpart must exist, or this test proves nothing');
    /** @type {[string, string, unknown?][]} */
    const pairs = [
      ['GET', '/api/v1/health/live'],
      ['GET', '/api/v1/sets'],
      ['POST', '/api/v1/auth/login', { username: 'nobody', password: 'nothing-at-all-1' }],
      ['GET', '/api/v1/papierkorb'],
      ['GET', '/api/v1'],
    ];
    for (const [method, path, body] of pairs) {
      const r = await ask(base, method, path, body);
      assert.equal(r.status, 404, `${method} ${path} answered ${r.status}`);
      assert.equal(r.json?.code, 'not_found', `${method} ${path}: ${JSON.stringify(r.json)}`);
      assert.equal(r.deprecation, null, `${method} ${path} still carries a Deprecation header`);
      assert.equal(r.sunset, null, `${method} ${path} still carries a Sunset header`);
    }
  });

  await t.test('the old image proxy addresses answer 404', async () => {
    const v2 = await ask(base, 'GET', `/api/v2/img-proxy?${IMAGE}`);
    assert.notEqual(v2.status, 404, 'the v2 image proxy is not registered');
    for (const path of ['/api/v1/img-proxy', '/api/img-proxy']) {
      const r = await ask(base, 'GET', `${path}?${IMAGE}`);
      assert.equal(r.status, 404, `${path} answered ${r.status}`);
      assert.equal(r.json?.code, 'not_found');
    }
  });
});
