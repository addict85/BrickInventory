/**
 * GET /api/v2/parts/changes: the app's offline parts list catches up with the groups written or removed since
 * the cursor of its last fetch, instead of every page again. A cursor of another scope or none starts over.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   C  parts_summary_revived without its DELETE → red: “a group that comes back is no longer removed”
 * Counter-checks (planned, verify in test phase):
 *   A  trigger trg_parts_summary_stamp dropped (migration 0258) → red: “a rebuild names only the changed groups”
 *      (pa3 and pa4 missing, their rows keep changed_xid 0)
 *   B  trigger trg_parts_summary_gone dropped → red: the same test (pa2 not in `removed`)
 *   D  changesCursor() taken after the rows in readParts → red: “a write during the fetch comes again”
 *   E  parsedCursor() ignoring the scope tag → red: “a cursor of another scope starts over”
 *   F  partsChangesQuery() without the MAX_CHANGES check → red: “too many changes start over”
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
const { holdsSet, holdsPart } = require('../helpers/inventory');

test('parts list changes since a cursor', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const PS = _req('src/parts/summary.js');
  const CH = _req('src/parts/changes.js');
  const NAME = `pchg-${process.pid}`,
    SN = `PCH${process.pid}-1`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const U = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [NAME],
    )
  ).id;
  await db.run(`INSERT INTO part_catalog (part_number, part_name) VALUES ('pc1','Eins'),('pc2','Zwei'),('pc3','Drei'),
                ('pc4','Vier') ON CONFLICT (part_number) DO NOTHING`);
  await holdsSet(db, U, SN, 1);
  for (const [nr, color, qty] of /** @type {const} */ ([
    ['pc1', 5, 2],
    ['pc2', 1, 1],
    ['pc3', 5, 4],
  ]))
    await holdsPart(db, U, nr, { setNumber: SN, colorId: color, quantity: qty });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [U]).catch(() => {});
    await db.run('DELETE FROM set_parts WHERE set_number = $1', [SN]).catch(() => {});
    await db.run(`DELETE FROM part_catalog WHERE part_number IN ('pc1','pc2','pc3','pc4')`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await PS.rebuildNow(U);
  const { base } = testServer(_req, { session: { userId: U, username: NAME }, t });
  const get = async (/** @type {string} */ path) => {
    const r = await fetch(`${base}${path}`);
    assert.equal(r.status, 200, path);
    return /** @type {any} */ (await r.json());
  };
  const changes = (/** @type {string} */ since) => get(`/api/v2/parts/changes?since=${encodeURIComponent(since)}`);
  /** @param {any} body */
  const keys = body => body.parts.map((/** @type {any} */ p) => `${p.bl_part_number}|${p.color_id}`).sort();

  /** @param {any} r */
  const empty = r => !keys(r).length && !r.removed.length;
  // The horizon is cluster-wide: another suite's open transaction keeps a cursor before the writes of this
  // test, and they come again (at least once, by design). A cursor taken once nothing older is open starts
  // after them; `take` reads a fresh one until then. Who still holds it is named if the wait runs out.
  let holder = '';
  const quiet = async (/** @type {() => Promise<string>} */ take, /** @type {number} */ ms) => {
    let cursor = await take();
    for (const until = Date.now() + ms; !empty(await changes(cursor)); cursor = await take()) {
      if (Date.now() > until) {
        const open = await db.all(`SELECT datname, application_name, state, now() - xact_start AS open_for,
          left(query, 160) AS query FROM pg_stat_activity WHERE backend_xid IS NOT NULL ORDER BY xact_start LIMIT 3`);
        holder = `older transactions still open: ${JSON.stringify(open)}`;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return cursor;
  };

  const list = await get('/api/v2/parts?exclude_manual=1&changes=1');
  assert.deepEqual(keys(list), ['pc1|5', 'pc2|1', 'pc3|5']);
  const start = await quiet(
    async () => String((await get('/api/v2/parts?exclude_manual=1&changes=1')).changes_cursor),
    30_000,
  );
  assert.match(start, /^\d+\.[0-9a-f]{12}$/);

  await t.test('nothing changed: an empty answer that keeps going', async () => {
    const r = await changes(start);
    assert.equal(r.reset, false);
    assert.deepEqual(r.parts, [], holder);
    assert.deepEqual(r.removed, [], holder);
    assert.match(String(r.cursor), /^\d+\.[0-9a-f]{12}$/);
  });

  let next = start;
  await t.test('a rebuild names only the changed groups, and what is gone', async () => {
    await db.run(`DELETE FROM parts WHERE user_id = $1 AND part_number = 'pc2'`, [U]);
    await holdsPart(db, U, 'pc4', { setNumber: SN, colorId: 5, quantity: 3 });
    await db.run(`UPDATE set_parts SET quantity = 6 WHERE set_number = $1 AND part_number = 'pc3'`, [SN]);
    await PS.rebuildNow(U);
    const r = await changes(start);
    assert.equal(r.reset, false);
    assert.deepEqual(keys(r), ['pc3|5', 'pc4|5']);
    assert.equal(r.parts.find((/** @type {any} */ p) => p.bl_part_number === 'pc3').total_quantity, 6);
    assert.deepEqual(r.removed, [{ bl_part_number: 'pc2', color_id: 1 }]);
    next = await quiet(async () => String((await changes(start)).cursor), 15_000);
    const again = await changes(next);
    assert.deepEqual([keys(again), again.removed], [[], []], `the new cursor starts after them ${holder}`);
  });

  await t.test('a group that comes back is no longer removed', async () => {
    await holdsPart(db, U, 'pc2', { setNumber: SN, colorId: 1, quantity: 1 });
    await PS.rebuildNow(U);
    const r = await changes(next);
    assert.deepEqual(keys(r), ['pc2|1']);
    assert.deepEqual(r.removed, []);
    const removed = await db.all('SELECT part_key FROM parts_summary_removed WHERE user_id = $1', [U]);
    assert.deepEqual(removed, []);
  });

  await t.test('a write during the fetch comes again', async () => {
    // The cursor is the oldest transaction still open: one that commits after it was read is not skipped.
    const open = await db.pool.connect();
    try {
      await open.query('BEGIN');
      await open.query(`UPDATE parts_summary SET total_quantity = 99 WHERE user_id = $1 AND part_key = 'pc1'`, [U]);
      const during = await get('/api/v2/parts?exclude_manual=1&changes=1');
      await open.query('COMMIT');
      const r = await changes(String(during.changes_cursor));
      // Other suites' open transactions may hold the cursor further back: pc1 must be there, more may.
      assert.equal(r.parts.find((/** @type {any} */ p) => p.bl_part_number === 'pc1')?.total_quantity, 99);
    } finally {
      open.release();
    }
  });

  await t.test('a cursor of another scope or none starts over', async () => {
    for (const since of ['', 'garbage', start.replace(/\.[0-9a-f]+$/, '.000000000000')]) {
      const r = await changes(since);
      assert.deepEqual([r.reset, r.cursor, r.parts, r.removed], [true, null, [], []], since);
    }
  });

  await t.test('too many changes start over', async () => {
    const many = Array.from({ length: CH.MAX_CHANGES + 1 }, (_, i) => `pcm${i}`);
    await db.run(
      `INSERT INTO parts_summary (user_id, part_key, color_id, part_number, bl_part_number)
       SELECT $1, n, 1, n, n FROM unnest($2::text[]) n`,
      [U, many],
    );
    const r = await changes(next);
    assert.equal(r.reset, true);
  });
});
