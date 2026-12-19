/**
 * A manual part or minifig is checked once, by the contract schema (src/contract/manualInput.ts): the
 * route parses the request, the wanted-list import parses each item with parsedInput(). The service takes
 * the checked input; a field the request leaves out keeps the default of its check (no color = 9999,
 * quantity 1). parsedInput() reports a check's own error like the route does. The CSV imports parse each
 * row with the same schema; only headers, dates and case are file-specific (csvSharedInput).
 *
 * Counter-checks (13.12.2026, each alone):
 *   A  in addManualPart `body.color_id ?? NO_COLOR` → `?? 0` → red: “a part without color and quantity
 *      gets no color and one piece” (color 0)
 *   B  in addManualMinifig `body.quantity ?? 1` → `?? 2` → red: “a minifig without quantity gets one”
 *   C  parsedInput() without rethrowing the check's own error → red: “the import reports the check's own
 *      error” (input_invalid instead of image_url_not_https)
 *   D  (14.12.2026) NewManualMinifig.bl_fig_number back to TEXT(64) → red: “the BrickLink number has the
 *      item number format” (200 instead of 400)
 *   E  (14.12.2026) importMinifigRow without parsedInput (fig number unchecked, condition as typed) → red:
 *      “a CSV row is checked by the same schema” (the bad number was added)
 *   F  (14.12.2026) csvSharedInput without toUpperCase on the condition → red: “a CSV row is checked by the
 *      same schema” (condition N instead of U)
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
const { testSources, testServices, testAccess } = require('../helpers/sources');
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
  // The CSV imports run as a job (collection.runImport).
  const worker = _req('jobs/startJobs.js').startJobWorker(testServices(), { kinds: ['csv_import'], tickMs: 50 });
  t.after(async () => {
    await worker.stop(0);
    await testAccess().notification.close();
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  testSources(t, {
    lookupPart: async () => /** @type {null} */ (null),
    getMinifigInfo: async () => /** @type {null} */ (null),
    bricklinkRequest: async () => ({ avg_price: '0', qty_avg_price: '0', total_quantity: '0' }),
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

  await t.test('the BrickLink number has the item number format', async () => {
    const r = await post('/api/v2/minifigs', { fig_number: 'mei-0002', bl_fig_number: 'sw 0001' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.code, 'field_number_invalid');
    const empty = await post('/api/v2/minifigs', { fig_number: 'mei-0003', bl_fig_number: '' });
    assert.equal(empty.status, 200, JSON.stringify(empty.body));
  });

  await t.test('a CSV row is checked by the same schema', async () => {
    const fd = new FormData();
    const csv = 'fig_number,zustand,Preis,BrickLink-Nr\nmei-0004,u,"2,50",sw0004\n<b>x</b>,N,1,\n';
    fd.append('file', new Blob([csv], { type: 'text/csv' }), 'figs.csv');
    const r = await fetch(`${base}/api/v2/minifigs/import/csv`, { method: 'POST', body: fd });
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    assert.deepEqual(
      body.results.map((/** @type {any} */ e) => [e.fig_number, e.action]),
      [
        ['mei-0004', 'added'],
        ['<b>x</b>', 'error'],
      ],
    );
    const row = await db.get(
      `SELECT a.condition, a.unit_price::float AS price FROM minifig_acquisitions a
        WHERE a.user_id = $1 AND a.fig_number = 'mei-0004'`,
      [uid],
    );
    assert.deepEqual(row, { condition: 'U', price: 2.5 });
    assert.equal(
      (await db.get("SELECT count(*)::int AS n FROM minifigs WHERE user_id = $1 AND fig_number = '<b>x</b>'", [uid])).n,
      0,
    );
  });
});
