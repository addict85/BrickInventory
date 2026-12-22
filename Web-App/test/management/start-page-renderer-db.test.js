/**
 * `/` goes through the renderer over the real server, not as a static file: the start page carries
 * the server-side design and the signed-out skeleton, but no version. The release only reaches
 * administrators through /api/v2/health (the "More" page asks there); anonymously /health names none.
 *
 * Counter-check (22.11.2026): express.static with `index: 'index.html'` instead of `index: false`
 * (startup/app.ts) → red “the start page …” (no data-signed-out).
 * Counter-checks (each alone):
 *   A  a release stamp back into startPageHtml() with the login footer → red: “the start page …” at
 *      “the shell names no version”
 *   B  /health with `release` for everyone again (routes/health.ts) → red: “/health names the release
 *      only to administrators” (anonymous)
 *   C  /health without `release` for administrators → red: the same test (admin)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

test('the start page comes from the renderer; /health names the release only to administrators', {
  concurrency: 1,
}, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `health_chef_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const chef = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
       VALUES ($1, $1 || '@example.org', 'x', true, true, true) RETURNING id`,
      [name],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [chef]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const release = _req('src/infra/appVersion.js').appRelease();
  const { base } = testServer(_req, { t });

  await t.test('the start page …', async () => {
    const r = await fetch(`${base}/`);
    const html = await r.text();
    assert.equal(r.status, 200);
    assert.match(html, /<html[^>]*\sdata-signed-out/, 'the skeleton without a session comes from the renderer');
    assert.match(html, /<html[^>]*\sdata-theme="[a-z]+"/);
    // The More page joins with its part now; wherever its footer is in the shell, it stays empty.
    assert.doesNotMatch(html, /data-build-version>[^<]/, 'the "More" page footer stays empty in the shell');
    assert.ok(!html.includes(`Version ${release}`), 'the shell names no version');
  });

  await t.test('/health names the release only to administrators', async () => {
    const anonymous = await fetch(`${base}/api/v2/health`).then(r => r.json());
    assert.equal(anonymous.release, undefined, `anonymous: ${JSON.stringify(anonymous)}`);
    const admin = testServer(_req, { session: { userId: chef, username: name, isAdmin: true }, t }).base;
    const seen = await fetch(`${admin}/api/v2/health`).then(r => r.json());
    assert.equal(seen.release, release, `admin: ${JSON.stringify(seen)}`);
  });
});
