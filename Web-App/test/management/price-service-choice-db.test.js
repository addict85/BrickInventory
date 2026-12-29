/**
 * Choosing the price service through the real route: without its key Brick Owl would leave every price empty, so
 * the choice is refused and nothing is stored; a saved key starts loading its data at once.
 *
 * Counter-checks:
 *   A  checkGlobal() without the key rule → red: “without a key the choice is refused”
 *   B  followPriceService() no longer calls brickowlKeyChanged() → red: “a new key starts the load”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { adminProven, routerServer } = require('../helpers/server');

test('the choice of the price service', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  t.after(() => db.pool.end().catch(() => {}));
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_admin, is_active, email_verified)
       VALUES ('preis-wahl', 'x', true, true, true) RETURNING id`,
    )
  ).id;
  const { base } = routerServer(_req, {
    session: { userId: uid, isAdmin: true, ...adminProven() },
    t,
    routes: { '/api/v2': 'routes/api/settings.js' },
  });
  /** @param {Record<string, string>} body */
  const save = async body => {
    const r = await fetch(`${base}/api/v2/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  /** @param {string} key */
  const saved = async key => (await db.get('SELECT value FROM global_settings WHERE key = $1', [key]))?.value ?? null;

  await t.test('without a key the choice is refused', async () => {
    const r = await save({ price_service: 'brickowl' });
    assert.deepEqual([r.status, r.body.code], [400, 'price_service_needs_key']);
    assert.notEqual(await saved('price_service'), 'brickowl');
  });

  await t.test('a new key starts the load', async () => {
    await db.run(`DELETE FROM jobs WHERE type = 'brickowl'`);
    assert.equal((await save({ brickowl_api_key: 'schluessel' })).status, 200);
    assert.equal((await db.get(`SELECT COUNT(*)::int AS n FROM jobs WHERE type = 'brickowl'`)).n, 1);
  });

  await t.test('with the key both ways are free', async () => {
    assert.equal((await save({ price_service: 'brickowl' })).status, 200);
    assert.equal(await saved('price_service'), 'brickowl');
    assert.equal((await save({ price_service: 'bricklink' })).status, 200);
    assert.equal(await saved('price_service'), 'bricklink');
  });
});
