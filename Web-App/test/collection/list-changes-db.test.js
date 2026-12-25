/**
 * GET /api/v2/sets/changes and /minifigs/changes: the app's offline set and minifigure lists catch up with the
 * keys written since the cursor of their last fetch (migration 0263), read again through the list's own query.
 * A price of a held set counts as a change of its row; too many keys at once or a cursor of another scope start over.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  trigger trg_list_changes_ins_x on set_acquisitions dropped (0263) → red: “a purchase, a removal and a price”
 *      (S1 missing from `sets`)
 * Counter-checks (planned, verify in test phase):
 *   B  trg_list_changes_ins_sets on price_cache dropped → red: the same test (S3 missing)
 *   C  changedListKeys() without the HELD_KEYS filter → red: the same test (the foreign set in `removed`)
 *   D  setsChangesQuery() not reporting absent keys as removed → red: the same test (`removed` empty)
 *   E  list_changes_note_global() without the '*' above 1000 keys → red: “too many keys at once start over”
 *   F  parsedChangesCursor() ignoring the scope tag → red: “a cursor of another scope starts over”
 *   G  figsChangesQuery() without the keys filter in groupedMinifigs → red: “a minifigure group changes and leaves”
 *      (every group of the account comes back)
 *   H  readSets() taking changes_cursor after the rows → red: “a write during the fetch comes again”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const sources = require('../helpers/sources');
const _req = sources.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { quietCursor } = require('../helpers/quiet-cursor');
const { holdsSet, holdsMinifig, record, catalogSet } = require('../helpers/inventory');
const { contractTo } = require('../helpers/contract');

test('set and minifigure list changes since a cursor', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const SETS = _req('src/sets/changes/changes.js');
  const NAME = `lchg-${process.pid}`;
  const S = (/** @type {number} */ n) => `LCH${process.pid}${n}-1`;
  const FIG = `lchfig${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const U = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [NAME],
    )
  ).id;
  for (const n of [1, 2, 3, 4]) await catalogSet(db, S(n), { name: `Liste ${n}` });
  for (const n of [1, 2, 3]) await holdsSet(db, U, S(n), 1);
  await holdsMinifig(db, U, FIG, { quantity: 1 });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [U]).catch(() => {});
    await db.run('DELETE FROM price_cache WHERE set_number LIKE $1', [`LCH${process.pid}%`]).catch(() => {});
    await db.run('DELETE FROM price_history WHERE set_number LIKE $1', [`LCHX${process.pid}%`]).catch(() => {});
    await db.run('DELETE FROM set_catalog WHERE set_number LIKE $1', [`LCH${process.pid}%`]).catch(() => {});
    await db.run('DELETE FROM rb_sets WHERE set_num LIKE $1', [`LCH${process.pid}%`]).catch(() => {});
    await db.run(`DELETE FROM list_changes_global WHERE key LIKE $1 OR key LIKE $2`, [
      `lch${process.pid}%`,
      `LCH${process.pid}%`,
    ]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: U, username: NAME }, t });
  // contract-read-db.test.js has no cursor for the feeds: their answers are checked against the contract here.
  const get = async (/** @type {string} */ path) => {
    const r = await fetch(`${base}${path}`);
    assert.equal(r.status, 200, path);
    const body = await r.json();
    const checked = contractTo(_req, 'GET', path.split('?')[0])?.response?.safeParse(body);
    assert.ok(checked?.success, `${path}: ${JSON.stringify(checked?.error?.issues ?? 'no contract')}`);
    return /** @type {any} */ (body);
  };
  const setChanges = (/** @type {string} */ since) => get(`/api/v2/sets/changes?since=${encodeURIComponent(since)}`);
  const figChanges = (/** @type {string} */ since) =>
    get(`/api/v2/minifigs/changes?since=${encodeURIComponent(since)}&source=manual`);
  /** @param {any} body */
  const numbers = body => body.sets.map((/** @type {any} */ s) => s.set_number).sort();

  let holder = '';
  const quiet = async (
    /** @type {() => Promise<string>} */ take,
    /** @type {(since: string) => Promise<any>} */ changes,
    /** @type {number} */ ms,
  ) => {
    const isQuiet = async (/** @type {string} */ since) => {
      const r = await changes(since);
      return !(r.sets ?? r.figs).length && !r.removed.length;
    };
    const r = await quietCursor(db, take, isQuiet, ms);
    holder = r.holder;
    return r.cursor;
  };

  const list = await get('/api/v2/sets?page_size=60&changes=1');
  assert.deepEqual(numbers(list), [S(1), S(2), S(3)]);
  const start = await quiet(
    async () => String((await get('/api/v2/sets?page_size=60&changes=1')).changes_cursor),
    setChanges,
    30_000,
  );
  assert.match(start, /^\d+\.[0-9a-f]{12}$/);
  const figs = await get('/api/v2/minifigs?source=manual&changes=1');
  assert.deepEqual(
    figs.figs.map((/** @type {any} */ f) => f.fig_number),
    [FIG],
  );
  const figStart = await quiet(
    async () => String((await get('/api/v2/minifigs?source=manual&changes=1')).changes_cursor),
    figChanges,
    15_000,
  );

  await t.test('nothing changed: an empty answer that keeps going', async () => {
    const r = await setChanges(start);
    assert.deepEqual([r.reset, r.sets, r.removed], [false, [], []], holder);
    assert.match(String(r.cursor), /^\d+\.[0-9a-f]{12}$/);
    const f = await figChanges(figStart);
    assert.deepEqual([f.reset, f.figs, f.removed], [false, [], []], holder);
  });

  let next = start;
  await t.test('a purchase, a removal and a price name only their sets', async () => {
    await record(db, U, S(1), 2, { addedAt: '2026-01-02T10:00:00Z' });
    await db.run('DELETE FROM set_acquisitions WHERE user_id = $1 AND set_number = $2', [U, S(2)]);
    await db.run('DELETE FROM sets WHERE user_id = $1 AND set_number = $2', [U, S(2)]);
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price)
       VALUES ($1, 'N', 'CHF', 42, 42), ($2, 'N', 'CHF', 7, 7)`,
      [S(3), S(4)],
    );
    const r = await setChanges(start);
    assert.equal(r.reset, false);
    assert.deepEqual(numbers(r), [S(1), S(3)]);
    assert.equal(r.sets.find((/** @type {any} */ s) => s.set_number === S(1)).quantity, 3);
    assert.equal(typeof r.sets.find((/** @type {any} */ s) => s.set_number === S(3)).tile_price, 'number');
    assert.deepEqual(r.removed, [S(2)], 'the price of a set not held is no change of this list');
    next = await quiet(async () => (await setChanges(start)).cursor, setChanges, 15_000);
    const again = await setChanges(next);
    assert.deepEqual([again.sets, again.removed], [[], []], `the new cursor starts after them ${holder}`);
  });

  await t.test('a minifigure group changes and leaves', async () => {
    await db.run(`UPDATE minifig_acquisitions SET quantity = 5 WHERE user_id = $1 AND fig_number = $2`, [U, FIG]);
    const changed = await figChanges(figStart);
    assert.deepEqual(
      changed.figs.map((/** @type {any} */ f) => [f.fig_number, f.quantity]),
      [[FIG, 5]],
    );
    await db.run('DELETE FROM minifig_acquisitions WHERE user_id = $1 AND fig_number = $2', [U, FIG]);
    await db.run('DELETE FROM minifigs WHERE user_id = $1 AND fig_number = $2', [U, FIG]);
    const gone = await figChanges(changed.cursor);
    assert.deepEqual([gone.figs, gone.removed], [[], [{ fig_key: FIG, source: 'manual' }]]);
  });

  await t.test('a write during the fetch comes again', async () => {
    // The cursor is the oldest transaction still open: one that commits after it was read is not skipped.
    const open = await db.pool.connect();
    try {
      await open.query('BEGIN');
      await open.query(
        `INSERT INTO set_acquisitions (user_id, set_number, quantity, condition, created_at)
         VALUES ($1, $2, 4, 'N', '2025-05-05T10:00:00Z')`,
        [U, S(3)],
      );
      const during = await get('/api/v2/sets?page_size=60&changes=1');
      await open.query('COMMIT');
      const r = await setChanges(String(during.changes_cursor));
      // Other suites' open transactions may hold the cursor further back: S3 must be there, more may.
      assert.equal(r.sets.find((/** @type {any} */ s) => s.set_number === S(3))?.quantity, 5);
    } finally {
      open.release();
    }
  });

  await t.test('a cursor of another scope or none starts over', async () => {
    for (const since of ['', 'garbage', start.replace(/\.[0-9a-f]+$/, '.000000000000')]) {
      const r = await setChanges(since);
      assert.deepEqual([r.reset, r.cursor, r.sets, r.removed], [true, null, [], []], since);
    }
  });

  await t.test('too many keys at once start over', async () => {
    const before = (await setChanges(next)).cursor;
    await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price)
       SELECT 'LCHX' || $1::text || g || '-1', 'N', 'CHF', 1 FROM generate_series(1, $2::int) g`,
      [String(process.pid), SETS.MAX_SET_CHANGES + 1],
    );
    const r = await setChanges(before);
    assert.equal(r.reset, true);
  });
});
