/**
 * The lists the app keeps offline answer conditionally (contract: `conditional`): a 200 carries the ETag of its
 * body, the same tag in If-None-Match gets 304 without a body, and any change to the list gives a new tag.
 *
 * Counter-checks (20.12.2026, written before the first run, still to be measured):
 *   A  contractRouter without `answerConditionally` → red: “an unchanged page answers 304” (no ETag, 200)
 *   B  namesTag() comparing the raw header (no W/, no suffix stripping) → red: “a tag a compressing proxy
 *      suffixed still names the page”
 *   C  listTag() over a constant instead of the body → red: “a change gives a new tag” (304 after the edit)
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

test('offline lists answer conditionally', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `lcd-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [name],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  testSources(t, {
    lookupPart: async () => /** @type {null} */ (null),
    bricklinkRequest: async () => ({ avg_price: '0', qty_avg_price: '0', total_quantity: '0' }),
  });
  const { base } = testServer(_req, { session: { userId: uid, username: name }, t });
  const add = async (/** @type {string} */ number) => {
    const r = await fetch(`${base}/api/v2/parts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ part_number: number, part_name: 'Probe', quantity: 2 }),
    });
    assert.equal(r.status, 200, await r.text());
  };
  const list = (/** @type {Record<string, string>} */ headers = {}) =>
    fetch(`${base}/api/v2/parts/manual`, { headers });

  await add('lcd3001');
  const first = await list();
  assert.equal(first.status, 200);
  const tag = first.headers.get('etag');
  const body = await first.json();
  assert.deepEqual(
    body.parts.map((/** @type {any} */ p) => p.part_number),
    ['lcd3001'],
  );

  await t.test('an unchanged page answers 304 without a body', async () => {
    assert.match(String(tag), /^"[A-Za-z0-9_-]{32}"$/);
    const again = await list({ 'If-None-Match': String(tag) });
    assert.equal(again.status, 304);
    assert.equal(await again.text(), '');
  });

  await t.test('a tag a compressing proxy suffixed still names the page', async () => {
    const suffixed = `W/${String(tag).replace(/"$/, '-gzip"')}`;
    assert.equal((await list({ 'If-None-Match': `"other", ${suffixed}` })).status, 304);
  });

  await t.test('a change gives a new tag and the full list', async () => {
    await add('lcd3002');
    const changed = await list({ 'If-None-Match': String(tag) });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('etag'), tag);
    assert.equal((await changed.json()).parts.length, 2);
  });
});
