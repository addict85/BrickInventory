/**
 * A manual part or minifig is checked once, by the contract schema (src/contract/manualInput.ts): the
 * route parses the request, the wanted-list import parses each item with parsedInput(). The service takes
 * the checked input; a field the request leaves out keeps the default of its check (no color = 9999,
 * quantity 1). parsedInput() reports a check's own error like the route does.
 *
 * Counter-checks (13.12.2026, each alone):
 *   A  in addManualPart `body.color_id ?? NO_COLOR` → `?? 0` → red: “a part without color and quantity
 *      gets no color and one piece” (color 0)
 *   B  in addManualMinifig `body.quantity ?? 1` → `?? 2` → red: “a minifig without quantity gets one”
 *   C  parsedInput() without rethrowing the check's own error → red: “the import reports the check's own
 *      error” (input_invalid instead of image_url_not_https)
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
const { parsedInput } = _req('src/contract/input.js');
const { NewManualPart } = _req('src/contract/manualInput.js');

test('manual entries are checked by the contract once', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `mei-${process.pid}`;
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
  const { base } = testServer(_req, { session: { userId: uid, username: name }, t });
  const post = async (/** @type {string} */ path, /** @type {object} */ body) => {
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };

  await t.test('a part without color and quantity gets no color and one piece', async () => {
    const r = await post('/api/v2/parts', { part_number: 'mei3001', part_name: 'Probe', unit_price: 0.5 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = await db.get(
      `SELECT p.color_id, (SELECT SUM(a.quantity)::int FROM part_acquisitions a
                            WHERE a.user_id = p.user_id AND a.part_number = p.part_number AND a.color_id = p.color_id) AS quantity
         FROM parts p WHERE p.user_id = $1 AND p.part_number = 'mei3001'`,
      [uid],
    );
    assert.deepEqual(row, { color_id: 9999, quantity: 1 });
  });

  await t.test('a minifig without quantity gets one', async () => {
    const r = await post('/api/v2/minifigs', { fig_number: 'mei-0001', fig_name: 'Probe', unit_price: 1 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = await db.get(
      `SELECT (SELECT SUM(a.quantity)::int FROM minifig_acquisitions a
                WHERE a.user_id = m.user_id AND a.fig_number = m.fig_number) AS quantity
         FROM minifigs m WHERE m.user_id = $1 AND m.fig_number = 'mei-0001'`,
      [uid],
    );
    assert.deepEqual(row, { quantity: 1 });
  });

  await t.test("the import reports the check's own error", () => {
    assert.throws(
      () => parsedInput(NewManualPart, { part_number: 'mei3001', image_url: 'http://example.org/a.png' }),
      (/** @type {any} */ e) => e.code === 'image_url_not_https',
    );
    assert.throws(
      () => parsedInput(NewManualPart, { part_number: 'mei3001', colour: 1 }),
      (/** @type {any} */ e) => e.code === 'field_unknown',
    );
    assert.equal(parsedInput(NewManualPart, { part_number: ' mei3001 ', quantity: '3' }).quantity, 3);
  });
});
