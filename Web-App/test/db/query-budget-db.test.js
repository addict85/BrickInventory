/**
 * Query budget per endpoint: the main read endpoints send the same number of statements for a collection of
 * three items as for one of thirty, and no more than an upper limit. An endpoint that asks once per row (N+1)
 * grows with the collection and turns red here. The count comes from X-Query-Count (src/http/queryTally.ts).
 * A stock beyond every bounded memory (6,000 parts) keeps the limit too: a memory that overflows is an N+1 only
 * a large collection sees.
 *
 * Counter-checks (measured 25.12.2026, each alone):
 *   D  loadBlNumbersBefore() asks per number and remembers no miss → red: /api/v2/parts/manual and
 *      /api/v2/finance/parts-valuation (one bl_mapping query per part)
 *   E  partCacheKeys() translates through the shared memory (5,000 numbers) again → red: only “a stock larger
 *      than the number memory” for /api/v2/parts/manual (5,009 statements)
 *   F  the prices seeded in EUR, while the accounts keep their default → red: “the collections have market prices”
 * Counter-checks (planned, verify in test phase):
 *   A  readMinifigs(): conditionCountsOfManualMinifigs() called once per figure → red: GET /api/v2/minifigs
 *   B  noteQuery() removed from txQueries (db/transaction.ts) → red: “every answer names its count” (0 for /sets)
 *   C  queryTally() not mounted in startup/app.ts → red: the same test (header missing)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { DEFAULT_CURRENCY } = _req('src/contract/currencies.js');
const { holdsSet, holdsPart, holdsMinifig, catalogSet } = require('../helpers/inventory');

/** Statements one request may send at most; the summary and the guards take a share of it. */
const UPPER_LIMIT = 24;
/** A second, larger collection may cost this many statements more (a cache refreshed on the way). */
const SLACK = 2;
/** More different parts than any bounded memory holds (SUPPLEMENT_MAX in blLookup.ts is 5,000). */
const LARGE_STOCK = 6000;

const ENDPOINTS = [
  '/api/v2/sets?page_size=50',
  '/api/v2/sets?page_size=50&sort=value_desc',
  '/api/v2/parts?page_size=50&exclude_manual=1',
  '/api/v2/parts?page_size=50',
  '/api/v2/parts/stats',
  '/api/v2/parts/manual',
  '/api/v2/minifigs?page_size=50',
  '/api/v2/minifigs/manual?page_size=50',
  '/api/v2/minifigs/stats',
  '/api/v2/wanted?page_size=50',
  '/api/v2/catalog/sets?page_size=50',
  '/api/v2/stats',
  '/api/v2/finance/valuation?page_size=50',
  '/api/v2/finance/parts-valuation?page_size=50',
  '/api/v2/finance/minifigs-valuation?page_size=50',
  '/api/v2/finance/pnl?page_size=50',
  '/api/v2/finance/overview',
];

test('read endpoints keep their query budget', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  /** @param {string} name @param {number} n */
  const collection = async (name, n) => {
    await db.run('DELETE FROM users WHERE username = $1', [name]);
    const uid = (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
        [name],
      )
    ).id;
    for (let i = 0; i < n; i++) {
      const sn = `qb${P}${name.length}${i}-1`;
      await catalogSet(db, sn, { name: `Budget ${i}`, year: 2020 + (i % 5), theme: 'Budget', pieces: 100 + i });
      await holdsSet(db, uid, sn, 1, { price: 20 + i, addedAt: `2026-0${1 + (i % 9)}-1${i % 9}T10:00:00Z` });
      await db.run(
        `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
         VALUES ($1,'N',$2,10,30,50,30,5,NOW()) ON CONFLICT DO NOTHING`,
        [sn, DEFAULT_CURRENCY],
      );
      await db.run(
        `INSERT INTO price_history (set_number, condition, currency_code, avg_price, recorded_at)
         SELECT $1, 'N', $2, 20 + m, NOW() - make_interval(months => m) FROM generate_series(0, 3) m`,
        [sn, DEFAULT_CURRENCY],
      );
      await holdsPart(db, uid, `qbp${P}-${i}`, { colorId: i % 4, quantity: 2 + i, price: 0.1 });
      await db.run(
        `INSERT INTO part_price_cache (part_number, color_id, condition, currency_code, avg_price)
         SELECT $1, $2, c, $3, 0.2 FROM (VALUES ('N'), ('U')) x(c) ON CONFLICT DO NOTHING`,
        [`qbp${P}-${i}`, i % 4, DEFAULT_CURRENCY],
      );
      await holdsPart(db, uid, `qbs${P}-${i}`, { setNumber: sn, colorId: 1, quantity: 4 });
      await holdsMinifig(db, uid, `qbf${P}-${name.length}-${i}`, { quantity: 1, price: 3 });
      await db.run(
        `INSERT INTO minifig_price_cache (fig_number, condition, currency_code, avg_price)
         SELECT $1, c, $2, 4 FROM (VALUES ('N'), ('U')) x(c) ON CONFLICT DO NOTHING`,
        [`qbf${P}-${name.length}-${i}`, DEFAULT_CURRENCY],
      );
      await holdsMinifig(db, uid, `qbg${P}-${name.length}-${i}`, { setNumber: sn });
      await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, $2, 'N')`, [uid, `w${sn}`]);
    }
    return uid;
  };
  const small = await collection(`qb-small-${P}`, 3);
  const large = await collection(`qb-large-${P}-x`, 30);
  const huge = await collection(`qb-huge-${P}`, 0);
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
     SELECT $1, NULL, $2 || g, g % 4, 'manual' FROM generate_series(1, $3::int) g`,
    [huge, `qbh${P}-`, LARGE_STOCK],
  );
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, condition, currency)
     SELECT $1, $2 || g, g % 4, 1, 'N', 'CHF' FROM generate_series(1, $3::int) g`,
    [huge, `qbh${P}-`, LARGE_STOCK],
  );
  // Without statistics the first read plans for an empty table; autovacuum would only come within a minute.
  await db.run('ANALYZE parts, part_acquisitions');
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[small, large, huge]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const serverOf = (/** @type {number} */ userId, /** @type {string} */ username) =>
    testServer(_req, { session: { userId, username }, t }).base;
  const bases = { small: serverOf(small, `qb-small-${P}`), large: serverOf(large, `qb-large-${P}-x`) };
  const hugeBase = serverOf(huge, `qb-huge-${P}`);

  /** The count of the second call: the first may fill a summary or cache once. */
  const count = async (/** @type {string} */ base, /** @type {string} */ path) => {
    await fetch(`${base}${path}`).then(r => r.arrayBuffer());
    const r = await fetch(`${base}${path}`);
    await r.arrayBuffer();
    assert.equal(r.status, 200, `${path}: ${r.status}`);
    const header = r.headers.get('x-query-count');
    assert.ok(header !== null && Number(header) > 0, `${path}: every answer names its count, got ${header}`);
    return Number(header);
  };

  // Without prices in the accounts' currency the finance endpoints answer early and every count below is too good.
  await t.test('the collections have market prices', async () => {
    for (const [base, sets] of /** @type {[string, number][]} */ ([
      [bases.small, 3],
      [bases.large, 30],
    ])) {
      const o = await (await fetch(`${base}/api/v2/finance/overview`)).json();
      assert.deepEqual([o.currency, o.positions.valued], [DEFAULT_CURRENCY, 3 * sets], JSON.stringify(o.positions));
      assert.ok(o.chart.points.length >= 3, `${o.chart.points.length} months`);
    }
  });

  for (const path of ENDPOINTS)
    await t.test(path, async () => {
      const few = await count(bases.small, path);
      const many = await count(bases.large, path);
      t.diagnostic(`${path}: ${few} statements for 3 items, ${many} for 30`);
      assert.ok(many <= few + SLACK, `${path}: ${many} statements for 30 items, ${few} for 3 — one per row?`);
      assert.ok(many <= UPPER_LIMIT, `${path}: ${many} statements, at most ${UPPER_LIMIT}`);
    });

  for (const path of ['/api/v2/parts/manual', '/api/v2/finance/parts-valuation?page_size=50'])
    await t.test(`a stock larger than the number memory: ${path}`, async () => {
      const many = await count(hugeBase, path);
      t.diagnostic(`${path}: ${many} statements for ${LARGE_STOCK} parts`);
      assert.ok(many <= UPPER_LIMIT, `${path}: ${many} statements for ${LARGE_STOCK} parts, at most ${UPPER_LIMIT}`);
    });
});
