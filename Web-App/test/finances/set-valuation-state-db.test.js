/**
 * The set valuation of a scope is stored (migration 0212) and gives the same numbers as the calculation:
 * the gallery sorts and pages by it in SQL (also with a keyset cursor), /pnl and the finance overview read
 * it instead of revaluing the collection, and a new price or a changed purchase makes it stale again.
 *
 * Counter-checks (each alone):
 *   A  valuationFor() always recomputes (the `state.built === state.current` branch removed) → red: “a
 *      second /pnl reads the stored valuation” (the price query runs again)
 *   B  storedSetRows() without `values.firstPrice` → red: “the stored valuation gives the calculated /pnl”
 *      (baseline of the set without a purchase price)
 *   C  trg_list_changes_upd_sets dropped on price_cache → red: “a new price reorders the gallery”
 *   D  valueKeys() breaks ties by `s.set_number` ascending → red: “the SQL order equals the in-memory
 *      order”
 *   E  the keyset branch in readSetsIn() back to cursor_invalid for value sorts → red: “cursor pages give the
 *      same order”
 *   F  trg_bump_valuation_version_upd dropped on set_acquisitions → red: “a changed purchase reorders by
 *      development”
 *   G  valuationFor() stores with readTogether() again (no savepoint, no catch) → red: “a failed store
 *      leaves the read intact” (the GET answers 500: the read's transaction is aborted)
 *   H  list_changes_note_global() noting one shared key with every change → red: “price writers on two
 *      connections do not wait for each other”
 *   I  (26.12.2026) heldSetsChanges() over every key instead of the scope's sets → red: “a price of a set nobody
 *      here owns …”
 *   J  (26.12.2026) heldSetsChanges() without the key '*' → red: the same test (“a change of the rates …”)
 *   K  the first price in marketPricesNowAndFirst() ordered descending → red: “the stored valuation gives the
 *      calculated /pnl” (baseline 25, the newest price)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const inv = require('../helpers/inventory');
const pg = require(path.join(ROOT, 'node_modules', 'pg'));

const db = S.testData();
const P = process.pid;

/** Set number, market price, purchase price, first recorded price, used: equal values on purpose. */
/** @type {[string, number | null, number | null, number | null, boolean][]} */
const SETS = [
  [`vst${P}a-1`, 120, 100, 90, false],
  [`vst${P}b-1`, 80, 100, null, true],
  [`vst${P}c-1`, 120, 60, null, false],
  [`vst${P}d-1`, null, 50, null, false],
  [`vst${P}e-1`, 30, null, 20, false],
  [`vst${P}f-1`, null, null, null, false],
  [`vst${P}g-1`, 120, 100, null, false],
];
const NUMBERS = SETS.map(s => s[0]);
const FOREIGN = `vst${P}z-1`;

/** SQL statements sent while `f` runs. @template T @param {() => Promise<T>} f */
async function recorded(f) {
  const proto = pg.Client.prototype;
  const query = proto.query;
  /** @type {string[]} */
  const sent = [];
  proto.query = function (/** @type {any[]} */ ...a) {
    const text = typeof a[0] === 'string' ? a[0] : a[0]?.text;
    if (typeof text === 'string') sent.push(text);
    return query.apply(this, a);
  };
  try {
    return { result: await f(), sent };
  } finally {
    proto.query = query;
  }
}

test('the stored set valuation sorts the gallery and answers /pnl', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `vst_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'CHF')`, [uid]);
  for (const [i, [sn, market, purchase, first, used]] of SETS.entries()) {
    // Two sets added at the same moment: the tie of the default order needs the set number.
    const addedAt = new Date(Date.UTC(2026, 0, 10 - Math.min(i, 5))).toISOString();
    await inv.holdsSet(db, uid, sn, 1 + (i % 2), { price: purchase, addedAt, condition: used ? 'U' : 'N' });
    await db.run('UPDATE sets SET added_at = $3 WHERE user_id = $1 AND set_number = $2', [uid, sn, addedAt]);
    if (market !== null)
      await db.run(
        `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, total_quantity)
         VALUES ($1, $3, 'CHF', $2::numeric, $2::numeric, $2::numeric - 5, $2::numeric + 5, 3)`,
        [sn, market, used ? 'U' : 'N'],
      );
    if (first !== null)
      await db.run(
        `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
         VALUES ($1, 'N', 'CHF', $2, $2, '2025-01-01'), ($1, 'N', 'CHF', $2 + 5, $2 + 5, '2025-06-01')`,
        [sn, first],
      );
  }
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run('DELETE FROM price_cache WHERE set_number = ANY($1)', [[...NUMBERS, FOREIGN]]).catch(() => {});
    await db.run('DELETE FROM price_history WHERE set_number = ANY($1)', [NUMBERS]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  /** @returns {Promise<any>} */
  const get = async (/** @type {string} */ p) => await (await fetch(`${base}${p}`)).json();
  const finances = S.testServices().finances;

  /** The order the in-memory sort gave: by value, sets without one last, ties in the default order. */
  const expectedOrder = async (/** @type {string} */ sort) => {
    const tiles = await S.asAccount(uid, () => finances.setTiles(uid, [uid], NUMBERS));
    const byDefault = (
      await db.all('SELECT set_number FROM sets WHERE user_id = $1 ORDER BY added_at DESC, set_number DESC', [uid])
    ).map((/** @type {{ set_number: string }} */ r) => r.set_number);
    const field = sort.startsWith('value') ? 'tile_value_total' : 'tile_pnl_pct';
    const desc = sort.endsWith('desc');
    return byDefault
      .map((n, i) => ({ n, i, v: tiles.get(n)?.[field] ?? null }))
      .sort((a, b) =>
        a.v === null || b.v === null
          ? a.v === b.v
            ? a.i - b.i
            : a.v === null
              ? 1
              : -1
          : (desc ? b.v - a.v : a.v - b.v) || a.i - b.i,
      )
      .map(x => x.n);
  };

  /** A price written again, as the hourly run does: what is stored for its set's owners no longer applies. */
  const makeStale = () => db.run('UPDATE price_cache SET avg_price = avg_price WHERE set_number = $1', [`vst${P}a-1`]);

  await t.test('the SQL order equals the in-memory order, page by page', async () => {
    for (const sort of ['value_desc', 'value_asc', 'pnl_desc', 'pnl_asc']) {
      /** @type {string[]} */
      const pages = [];
      for (let page = 1; page <= 3; page++) {
        const r = await get(`/api/v2/sets?sort=${sort}&page=${page}&page_size=3`);
        assert.equal(r.total, SETS.length);
        pages.push(...r.sets.map((/** @type {any} */ s) => s.set_number));
      }
      assert.deepEqual(pages, await expectedOrder(sort), `the SQL order equals the in-memory order (${sort})`);
    }
    const state = await db.get('SELECT built_from FROM set_valuation_state WHERE user_id = $1', [uid]);
    assert.ok(state?.built_from, 'the valuation is stored');
  });

  await t.test('cursor pages give the same order', async () => {
    /** @type {string[]} */
    const seen = [];
    let cursor = '';
    for (let i = 0; i < 5 && cursor !== null; i++) {
      const r = await get(`/api/v2/sets?sort=value_desc&page_size=3&cursor=${encodeURIComponent(cursor)}`);
      assert.equal(r.success, true, JSON.stringify(r));
      seen.push(...r.sets.map((/** @type {any} */ s) => s.set_number));
      cursor = r.next_cursor;
    }
    assert.deepEqual(seen, await expectedOrder('value_desc'), 'cursor pages give the same order');
  });

  await t.test('the stored valuation gives the calculated /pnl', async () => {
    await makeStale();
    const fresh = await recorded(() => get('/api/v2/finance/pnl'));
    const stored = await recorded(() => get('/api/v2/finance/pnl'));
    assert.ok(
      fresh.sent.some(s => /FROM price_history/.test(s)),
      'the stale valuation is calculated',
    );
    assert.ok(!stored.sent.some(s => /FROM price_history/.test(s)), 'a second /pnl reads the stored valuation');
    assert.deepEqual(stored.result, fresh.result, 'the stored valuation gives the calculated /pnl');
    const unpaid = fresh.result.sets.find((/** @type {any} */ s) => s.set_number === `vst${P}e-1`);
    assert.deepEqual(
      [unpaid.purchase_price, unpaid.baseline_price, unpaid.baseline_pnl_percent],
      [null, 20, 50],
      'without a purchase price the first recorded price is the basis',
    );
    const overviewFresh = await (async () => {
      await makeStale();
      return get('/api/v2/finance/overview?period=max');
    })();
    const overviewStored = await get('/api/v2/finance/overview?period=max');
    const { as_of: _fresh, ...calculated } = overviewFresh;
    const { as_of: _stored, ...fromStore } = overviewStored;
    assert.deepEqual(fromStore, calculated, 'the overview is the same from the stored valuation');
  });

  await t.test('a price of a set nobody here owns leaves the stored valuation valid', async () => {
    await get('/api/v2/finance/pnl');
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price)
       VALUES ($1, 'N', 'CHF', 5, 5)`,
      [FOREIGN],
    );
    const read = await recorded(() => get('/api/v2/finance/pnl'));
    assert.ok(!read.sent.some(s => /FROM price_history/.test(s)), 'a foreign price revalues the collection');
    // Rates price every collection.
    await db.run(`INSERT INTO exchange_rates (currency, day, per_eur) VALUES ('ZZZ', '2026-01-01', 2)`);
    const after = await recorded(() => get('/api/v2/finance/pnl'));
    await db.run(`DELETE FROM exchange_rates WHERE currency = 'ZZZ'`);
    assert.ok(
      after.sent.some(s => /FROM price_history/.test(s)),
      'a change of the rates must revalue it',
    );
  });

  await t.test('a new price reorders the gallery', async () => {
    await db.run(`UPDATE price_cache SET avg_price = 500, qty_avg_price = 500 WHERE set_number = $1`, [`vst${P}e-1`]);
    const r = await get('/api/v2/sets?sort=value_desc&page=1&page_size=1');
    assert.equal(r.sets[0].set_number, `vst${P}e-1`, 'a new price reorders the gallery');
  });

  await t.test('a changed purchase reorders by development', async () => {
    await db.run(`UPDATE set_acquisitions SET purchase_price = 1 WHERE user_id = $1 AND set_number = $2`, [
      uid,
      `vst${P}d-1`,
    ]);
    await db.run(`UPDATE price_cache SET avg_price = 10, qty_avg_price = 10 WHERE set_number = $1`, [`vst${P}c-1`]);
    const before = (await get('/api/v2/sets?sort=pnl_desc&page=1&page_size=7')).sets.map(
      (/** @type {any} */ s) => s.set_number,
    );
    assert.deepEqual(before, await expectedOrder('pnl_desc'));
    await db.run(`UPDATE set_acquisitions SET purchase_price = 1000 WHERE user_id = $1 AND set_number = $2`, [
      uid,
      `vst${P}g-1`,
    ]);
    const after = (await get('/api/v2/sets?sort=pnl_desc&page=1&page_size=7')).sets.map(
      (/** @type {any} */ s) => s.set_number,
    );
    assert.deepEqual(after, await expectedOrder('pnl_desc'), 'a changed purchase reorders by development');
    assert.notDeepEqual(after, before);
  });

  await t.test('a failed store leaves the read intact', async () => {
    const before = await get('/api/v2/finance/pnl');
    await db.exec(`CREATE FUNCTION vst_fail_${P}() RETURNS trigger LANGUAGE plpgsql AS $$
                   BEGIN IF NEW.user_id = ${uid} THEN RAISE EXCEPTION 'store refused'; END IF; RETURN NEW; END $$;
                   CREATE TRIGGER vst_fail_${P} BEFORE INSERT ON set_valuation_state
                   FOR EACH ROW EXECUTE FUNCTION vst_fail_${P}();`);
    try {
      await db.run('DELETE FROM set_valuation_state WHERE user_id = $1', [uid]);
      await makeStale();
      const pnl = await get('/api/v2/finance/pnl');
      assert.equal(pnl.success, true, `a failed store leaves the read intact: ${JSON.stringify(pnl)}`);
      assert.deepEqual(pnl.sets, before.sets, 'the read answers from its own calculation');
      const order = (await get('/api/v2/sets?sort=value_desc&page=1&page_size=7')).sets.map(
        (/** @type {any} */ s) => s.set_number,
      );
      assert.deepEqual(order, await expectedOrder('value_desc'), 'the gallery sorts the tiles in memory');
    } finally {
      await db.exec(`DROP TRIGGER vst_fail_${P} ON set_valuation_state; DROP FUNCTION vst_fail_${P}();`);
    }
  });

  await t.test('price writers on two connections do not wait for each other', async () => {
    const a = new pg.Client({ connectionString: process.env.DATABASE_URL });
    const b = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await Promise.all([a.connect(), b.connect()]);
    try {
      const write = (/** @type {any} */ c, /** @type {string} */ nr) =>
        c.query(
          `INSERT INTO price_cache (set_number, condition, currency_code, avg_price) VALUES ($1, 'U', 'CHF', 5)
             ON CONFLICT (set_number, condition, currency_code, source) DO UPDATE SET avg_price = 5`,
          [nr],
        );
      await a.query('BEGIN');
      await b.query('BEGIN');
      await write(a, `vst${P}a-1`);
      await b.query("SET LOCAL lock_timeout = '2s'");
      // With a row every price writer updates, this statement waits for a's COMMIT and runs into the timeout.
      await write(b, `vst${P}c-1`);
      await b.query('COMMIT');
      await a.query('COMMIT');
    } finally {
      await Promise.all([a.end(), b.end()]);
    }
  });
});
