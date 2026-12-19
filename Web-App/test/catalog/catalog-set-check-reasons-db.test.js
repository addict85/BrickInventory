/**
 * GET /api/v2/catalog/sets/:nr for a number the local catalog lacks. Before the first catalog sync
 * the server asks Rebrickable and names why it cannot check: no key (503
 * rebrickable_key_missing), rate limit (503 rebrickable_throttled), no connection (502
 * rebrickable_unreachable). A number Rebrickable knows is 200 with `set: null`; with a loaded
 * catalog an unknown number is 404 set_not_in_catalog without asking Rebrickable.
 *
 * Counter-checks (12.12.2026, each alone):
 *   A  checkMissingSet without the RebrickableThrottled branch → red: “rate limit” (502 unreachable)
 *   B  the early getRbKey() check removed and RebrickableLocked no_key mapped to throttled → red:
 *      “missing key”
 *   C  the catalogLoaded() check removed → red: “loaded catalog” (fetchSet was asked)
 * That rbGet throws RebrickableThrottled on 429 is checked in clients-rebrickable.test.js.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { RebrickableLocked, RebrickableThrottled } = _req('clients/rebrickableErrors.js');
const { FetchError } = _req('src/infra/fetch.js');

test('why an uncatalogued set number cannot be checked', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const name = `cscr-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [name],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run("DELETE FROM rb_sets WHERE set_num LIKE '7777%'").catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: name }, t });
  let n = 0;
  /** A fresh number per case: setDetails remembers an answer per number. */
  const ask = async () => {
    const r = await fetch(`${base}/api/v2/catalog/sets/7777${++n}-1`);
    const body = await r.json();
    return { status: r.status, code: body.code ?? null, set: body.set };
  };
  assert.equal(
    (await db.get("SELECT count(*)::int AS n FROM rb_sets WHERE source = 'csv'")).n,
    0,
    'the test DB already has a catalog',
  );

  await t.test('missing key', async t2 => {
    testSources(t2, { getRbKey: async () => /** @type {null} */ (null) });
    assert.deepEqual(await ask(), { status: 503, code: 'rebrickable_key_missing', set: undefined });
  });

  await t.test('rate limit', async t2 => {
    testSources(t2, {
      getRbKey: async () => 'k',
      fetchSet: async () => {
        throw new RebrickableThrottled('429');
      },
    });
    assert.deepEqual(await ask(), { status: 503, code: 'rebrickable_throttled', set: undefined });
    testSources(t2, {
      fetchSet: async () => {
        throw new RebrickableLocked('quota', 'daily limit');
      },
    });
    assert.equal((await ask()).code, 'rebrickable_throttled');
  });

  await t.test('no connection', async t2 => {
    testSources(t2, {
      getRbKey: async () => 'k',
      fetchSet: async () => {
        throw new FetchError('network', 'ECONNREFUSED');
      },
    });
    assert.deepEqual(await ask(), { status: 502, code: 'rebrickable_unreachable', set: undefined });
  });

  await t.test('known to Rebrickable, unknown to it', async t2 => {
    const known = `7777${n + 1}-1`;
    testSources(t2, {
      getRbKey: async () => 'k',
      getThemeName: async () => /** @type {null} */ (null),
      fetchSet: async (/** @type {string} */ nr) =>
        nr === known
          ? {
              set_num: nr,
              name: 'Probe',
              year: 2020,
              theme_id: 1,
              num_parts: 10,
              set_img_url: /** @type {null} */ (null),
            }
          : null,
    });
    assert.deepEqual(await ask(), { status: 200, code: null, set: null });
    assert.deepEqual(await ask(), { status: 404, code: 'set_not_in_catalog', set: undefined });
  });

  await t.test('loaded catalog: unknown without asking Rebrickable', async t2 => {
    await db.run(
      "INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts, source) VALUES ('77770-1', 'Csv', 2020, 1, 1, 'csv')",
    );
    let asked = 0;
    testSources(t2, {
      getRbKey: async () => 'k',
      fetchSet: async () => {
        asked++;
        return /** @type {null} */ (null);
      },
    });
    assert.deepEqual(await ask(), { status: 404, code: 'set_not_in_catalog', set: undefined });
    assert.equal(asked, 0);
  });
});
