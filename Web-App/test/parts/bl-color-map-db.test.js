/**
 * GET /api/v2/parts/bl-color-map only reads: the BrickLink color numbers come from rb_colors, which
 * the catalog sync fills in one statement (bricklink.rememberBlColorNumbers). The request asks
 * Rebrickable nothing, so a broken answer there can no longer turn it into a 500.
 *
 * Counter-checks (16.12.2026, each alone; written before the first run, still to be measured):
 *   A  blColorMapQuery() takes the colors from sources.colors() instead of the table → red: “the map comes
 *      from the table …” (colors() was asked, 99701 missing)
 *   B  writeBlColorNumbers() without `rb_colors.id = x.id` (every row gets the number) → red: “the map
 *      comes from the table …” (99703 and other colors carry 502)
 *   C  rememberBlColorNumbers() without the dedupe → red: “a color named twice …” (UPDATE hits one row
 *      twice, or the first number wins)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testSources, testServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

const COLORS = [99701, 99702, 99703];

test('the BrickLink color map is read from the catalog', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `bcm-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [name],
    )
  ).id;
  await db.run('DELETE FROM rb_colors WHERE id = ANY($1)', [COLORS]);
  // 99703 has no BrickLink number: the sync must not give it one of the others.
  await db.run(`INSERT INTO rb_colors (id, name) VALUES (99701, 'A'), (99702, 'B'), (99703, 'C')`);
  t.after(async () => {
    await db.run('DELETE FROM rb_colors WHERE id = ANY($1)', [COLORS]).catch(() => {});
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /** @type {string[]} */
  const asked = [];
  testSources(t, {
    getRbKey: async () => 'test-key',
    colors: async function* () {
      asked.push('colors');
      yield { id: 99703, name: 'C', hex: /** @type {null} */ (null), blColorId: 503 };
    },
  });
  const { base } = testServer(_req, { session: { userId: uid, username: name }, t });
  const colorMap = async () => {
    const r = await fetch(`${base}/api/v2/parts/bl-color-map`);
    assert.equal(r.status, 200);
    return r.json();
  };

  await t.test('the map comes from the table; Rebrickable is not asked', async () => {
    // 99704 is not in the catalog: the number stays unwritten instead of creating a row.
    await testServices().bricklink.rememberBlColorNumbers([
      { colorId: 99701, blColorId: 501 },
      { colorId: 99702, blColorId: 502 },
      { colorId: 99704, blColorId: 504 },
    ]);
    const body = await colorMap();
    assert.equal(body.source, 'db');
    assert.deepEqual(
      COLORS.concat(99704).map(id => body.map[id] ?? null),
      [501, 502, null, null],
    );
    assert.deepEqual(asked, []);
  });

  await t.test('a color named twice keeps its last number', async () => {
    await testServices().bricklink.rememberBlColorNumbers([
      { colorId: 99701, blColorId: 511 },
      { colorId: 99701, blColorId: 521 },
    ]);
    assert.equal((await colorMap()).map[99701], 521);
  });
});
