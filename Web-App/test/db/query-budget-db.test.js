/**
 * Query budget per endpoint: the main read endpoints send the same number of statements for a collection of
 * three items as for one of thirty, and no more than an upper limit. An endpoint that asks once per row (N+1)
 * grows with the collection and turns red here. The count comes from X-Query-Count (src/http/queryTally.ts).
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  loadBlNumbersBefore() not remembering a number without mapping → red: /api/v2/finance/parts-valuation
 *      (one bl_mapping query per part)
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
const { holdsSet, holdsPart, holdsMinifig, catalogSet } = require('../helpers/inventory');

/** Statements one request may send at most; the summary and the guards take a share of it. */
const UPPER_LIMIT = 40;
/** A second, larger collection may cost this many statements more (a cache refreshed on the way). */
const SLACK = 2;

const ENDPOINTS = [
  '/api/v2/sets?page_size=50',
  '/api/v2/sets?page_size=50&sort=value_desc',
  '/api/v2/parts?page_size=50&exclude_manual=1',
  '/api/v2/parts?page_size=50',
  '/api/v2/parts/stats',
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
         VALUES ($1,'N','EUR',10,30,50,30,5,NOW()) ON CONFLICT DO NOTHING`,
        [sn],
      );
      await holdsPart(db, uid, `qbp${P}-${i}`, { colorId: i % 4, quantity: 2 + i, price: 0.1 });
      await holdsPart(db, uid, `qbs${P}-${i}`, { setNumber: sn, colorId: 1, quantity: 4 });
      await holdsMinifig(db, uid, `qbf${P}-${name.length}-${i}`, { quantity: 1, price: 3 });
      await holdsMinifig(db, uid, `qbg${P}-${name.length}-${i}`, { setNumber: sn });
      await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, $2, 'N')`, [uid, `w${sn}`]);
    }
    return uid;
  };
  const small = await collection(`qb-small-${P}`, 3);
  const large = await collection(`qb-large-${P}-x`, 30);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[small, large]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const serverOf = (/** @type {number} */ userId, /** @type {string} */ username) =>
    testServer(_req, { session: { userId, username }, t }).base;
  const bases = { small: serverOf(small, `qb-small-${P}`), large: serverOf(large, `qb-large-${P}-x`) };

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

  for (const path of ENDPOINTS)
    await t.test(path, async () => {
      const few = await count(bases.small, path);
      const many = await count(bases.large, path);
      t.diagnostic(`${path}: ${few} statements for 3 items, ${many} for 30`);
      assert.ok(many <= few + SLACK, `${path}: ${many} statements for 30 items, ${few} for 3 — one per row?`);
      assert.ok(many <= UPPER_LIMIT, `${path}: ${many} statements, at most ${UPPER_LIMIT}`);
    });
});
