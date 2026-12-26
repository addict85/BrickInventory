/**
 * EXPLAIN gate: the statements the main read endpoints really send are planned on a database of 200 accounts
 * (after ANALYZE), and none of them reads a per-account table (a table with user_id) by Seq Scan. A missing
 * index shows here before an account with a large collection waits for it. The statements are recorded at the
 * pg client while the endpoints answer, so the gate follows the code instead of a copied list of SQL.
 * Tables of a few pages are left out: there a sequential read is the planner's right choice, not a fault.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   C  quantityJoin() in minifigStats() without the account filter → red: “per-account tables read by Seq Scan”
 *      (minifig_acquisitions summed over every account)
 * Counter-checks (planned, verify in test phase):
 *   A  DROP INDEX idx_wanted_user and the unique key wanted_user_id_set_number_condition_key → red:
 *      “per-account tables read by Seq Scan” (wanted)
 *   B  the recorder no longer sees pool.query (only client.query) → red: “the endpoints were recorded”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

const ACCOUNTS = 200;
/** A table this small is read sequentially by design. */
const MIN_PAGES = 10;
const ENDPOINTS = [
  '/api/v2/sets?page_size=50',
  '/api/v2/sets?page_size=50&sort=value_desc',
  '/api/v2/sets?page_size=50&sort=price_desc',
  '/api/v2/parts?page_size=50&exclude_manual=1',
  '/api/v2/parts?page_size=50',
  '/api/v2/parts/manual?page_size=50',
  '/api/v2/parts/stats',
  '/api/v2/parts/colors',
  '/api/v2/minifigs?page_size=50',
  '/api/v2/minifigs/manual?page_size=50',
  '/api/v2/minifigs/stats',
  '/api/v2/wanted?page_size=50',
  '/api/v2/stats',
  '/api/v2/finance/valuation?page_size=50',
  '/api/v2/finance/parts-valuation?page_size=50',
  '/api/v2/finance/minifigs-valuation?page_size=50',
  '/api/v2/finance/pnl?page_size=50',
  '/api/v2/finance/overview',
];

/** @param {any} node @param {{ type: string, relation: string }[]} out */
function scans(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node['Node Type'] === 'Seq Scan') out.push({ type: 'Seq Scan', relation: node['Relation Name'] });
  for (const child of node.Plans ?? []) scans(child, out);
  return out;
}

test('the main read statements use an index on per-account tables', { concurrency: 1, timeout: 300_000 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const prefix = `eg${P}-`;
  await db.run('DELETE FROM users WHERE username LIKE $1', [`${prefix}%`]);
  await db.run(
    `INSERT INTO users (username, password_hash, is_active, email_verified)
     SELECT $1 || g, 'x', true, true FROM generate_series(1, ${ACCOUNTS}) g`,
    [prefix],
  );
  const ids = (await db.all('SELECT id FROM users WHERE username LIKE $1 ORDER BY id', [`${prefix}%`])).map(r => r.id);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const sn = `'eg${P}x' || ((u.id * 7 + k) % 2000 + 1) || '-1'`;
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, num_parts, source)
     SELECT 'eg${P}x' || g || '-1', 'Gate ' || g, 2000 + g % 25, 100 + g, 'api' FROM generate_series(1, 2000) g
     ON CONFLICT DO NOTHING`,
  );
  await db.run(`INSERT INTO set_catalog (set_number) SELECT set_num FROM rb_sets WHERE set_num LIKE 'eg${P}x%'
                ON CONFLICT DO NOTHING`);
  await db.run(
    `INSERT INTO sets (user_id, set_number) SELECT u.id, ${sn} FROM users u, generate_series(1, 40) k
      WHERE u.id = ANY($1)`,
    [ids],
  );
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, created_at)
     SELECT s.user_id, s.set_number, 1, 25, 'N', NOW() - (s.id % 300) * interval '1 day' FROM sets s
      WHERE s.user_id = ANY($1)`,
    [ids],
  );
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price, fetched_at)
     SELECT set_num, 'N', 'EUR', 30, 30, NOW() FROM rb_sets WHERE set_num LIKE 'eg${P}x%' ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO set_parts (set_number, part_number, color_id, quantity)
     SELECT set_num, 'egp' || k, k % 30, 2 FROM rb_sets, generate_series(1, 5) k WHERE set_num LIKE 'eg${P}x%'
     ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
     SELECT s.user_id, s.set_number, 'egp' || k, k % 30, 'set' FROM sets s, generate_series(1, 5) k
      WHERE s.user_id = ANY($1) ON CONFLICT DO NOTHING`,
    [ids],
  );
  await db.run(
    `INSERT INTO parts (user_id, part_number, color_id, source)
     SELECT u.id, 'egm' || k, k % 40, 'manual' FROM users u, generate_series(1, 200) k WHERE u.id = ANY($1)
     ON CONFLICT DO NOTHING`,
    [ids],
  );
  // Setup, not measurement: the plan with trigger times goes to the log in case this insert runs long.
  const acquisitionsPlan = await db.transaction(async (/** @type {any} */ tx) => {
    await tx.run('SET LOCAL statement_timeout = 0');
    return tx.all(
      `EXPLAIN (ANALYZE, BUFFERS)
       INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price, condition, created_at)
       SELECT p.user_id, p.part_number, p.color_id, 3, 0.1, 'N', NOW() FROM parts p
        WHERE p.user_id = ANY($1) AND p.source = 'manual'`,
      [ids],
    );
  });
  for (const r of acquisitionsPlan) t.diagnostic(r['QUERY PLAN']);
  await db.run(
    `INSERT INTO minifigs (user_id, fig_number, source)
     SELECT u.id, 'egf-' || k, 'manual' FROM users u, generate_series(1, 30) k WHERE u.id = ANY($1)
     ON CONFLICT DO NOTHING`,
    [ids],
  );
  await db.run(
    `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity, unit_price, condition, created_at)
     SELECT m.user_id, m.fig_number, 1, 4, 'N', NOW() FROM minifigs m WHERE m.user_id = ANY($1)`,
    [ids],
  );
  await db.run(
    `INSERT INTO wanted (user_id, set_number, condition)
     SELECT u.id, 'eg${P}x' || ((u.id * 13 + k) % 2000 + 1) || '-1', 'N' FROM users u, generate_series(1, 20) k
      WHERE u.id = ANY($1) ON CONFLICT DO NOTHING`,
    [ids],
  );
  await db.exec('ANALYZE');

  const owner = ids[0];
  const { base } = testServer(_req, { session: { userId: owner, username: `${prefix}1` }, t });
  // Warm-up: summaries and valuations are filled on the first call, then the read path is the steady one.
  for (const p of ENDPOINTS) await fetch(`${base}${p}`).then(r => r.arrayBuffer());
  await db.exec('ANALYZE');

  const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));
  /** @type {Map<string, unknown[]>} */
  const recorded = new Map();
  const original = Client.prototype.query;
  Client.prototype.query = function (/** @type {any} */ text, /** @type {any} */ values, /** @type {any[]} */ ...rest) {
    const sql = typeof text === 'string' ? text : text?.text;
    const params = Array.isArray(values) ? values : text?.values;
    if (typeof sql === 'string' && /^\s*(SELECT|WITH)\b/i.test(sql) && !/set_config|prove_|assert_account/i.test(sql))
      recorded.set(sql, params ?? []);
    return original.call(this, text, values, ...rest);
  };
  try {
    for (const p of ENDPOINTS) {
      const r = await fetch(`${base}${p}`);
      await r.arrayBuffer();
      assert.equal(r.status, 200, p);
    }
  } finally {
    Client.prototype.query = original;
  }
  t.diagnostic(`${recorded.size} distinct read statements recorded`);
  assert.ok(recorded.size >= 20, `the endpoints were recorded: ${recorded.size} statements`);

  const perAccount = new Set(
    (
      await db.all(
        `SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'user_id'
          WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relpages >= $1`,
        [MIN_PAGES],
      )
    ).map(r => r.relname),
  );
  /** @type {string[]} */
  const found = [];
  for (const [sql, params] of recorded) {
    const plan = (await db.all(`EXPLAIN (FORMAT JSON) ${sql}`, params))[0]['QUERY PLAN'][0].Plan;
    for (const s of scans(plan))
      if (perAccount.has(s.relation))
        found.push(`${s.relation} by Seq Scan in: ${sql.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
  assert.deepEqual(found, [], `per-account tables read by Seq Scan:\n${found.join('\n')}`);
});
