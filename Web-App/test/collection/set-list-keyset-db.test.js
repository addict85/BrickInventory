/**
 * The set list chooses its page before it sums the purchases, and it pages by keyset as well as by OFFSET:
 * keyset pages walk the same order as OFFSET pages, ties in the added date included (down to the
 * microsecond), and carry the first page's total. The purchase columns of a row are the same whichever
 * way the page was chosen. A cursor with a sort that has no keyset is refused.
 *
 * Counter-checks (18.12.2026, each alone):
 *   A  SET_SORTS.added_desc without its set-number tiebreak → red: “keyset pages walk the OFFSET order”
 *      (the three sets of the same instant come out in another order)
 *   B  ADDED_KEY as `s.added_at::timestamp(3)` (milliseconds) → red: the same test (a set is repeated)
 *   C  the lateral aggregate without `set_number = s.set_number` → red: “purchase columns …”
 *      (every row sums the purchases of all sets)
 *   D  the check of setKeyColumns() in readSetsIn() left out → red: “a cursor with another sort …” (200)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet } = require('../helpers/inventory');

test('set list: page first, keyset beside OFFSET', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const NAME = `ks-${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  const numbers = Array.from({ length: 7 }, (_, i) => `ks${P}${String.fromCharCode(97 + i)}-1`);
  for (const [i, sn] of numbers.entries()) await holdsSet(db, uid, sn, 1 + (i % 3), { price: 10 * (i + 1) });
  // Three sets of the same instant, two a microsecond apart: the order must not depend on the clock's precision.
  const at = ['2026-03-01 10:00:00.000001+00', '2026-03-01 10:00:00.000002+00'];
  for (const [i, sn] of numbers.entries())
    await db.run('UPDATE sets SET added_at = $3 WHERE user_id = $1 AND set_number = $2', [
      uid,
      sn,
      i < 3 ? at[0] : i < 5 ? at[1] : `2026-02-0${i}T00:00:00Z`,
    ]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  /** @returns {Promise<{ status: number, body: any }>} */
  const list = async (/** @type {string} */ query) => {
    const r = await fetch(`${base}/api/v2/sets?${query}`);
    return { status: r.status, body: await r.json() };
  };

  await t.test('keyset pages walk the OFFSET order and carry the total', async () => {
    for (const sort of ['added_desc', 'added_asc']) {
      /** @type {string[]} */
      const whole = (await list(`sort=${sort}&page=1&page_size=50`)).body.sets.map(
        (/** @type {any} */ s) => s.set_number,
      );
      assert.equal(whole.length, numbers.length, sort);
      /** @type {string[]} */
      const walked = [];
      let cursor = '';
      for (let i = 0; i < 6 && cursor !== null; i++) {
        const r = (await list(`sort=${sort}&page_size=2&cursor=${encodeURIComponent(cursor)}`)).body;
        assert.equal(r.total, numbers.length, `${sort}: total on keyset page ${i + 1}`);
        assert.equal('added_key' in (r.sets[0] ?? {}), false, 'the sort key stays inside the cursor');
        walked.push(...r.sets.map((/** @type {any} */ s) => s.set_number));
        cursor = r.next_cursor;
      }
      assert.equal(cursor, null, `${sort}: the last page ends the walk`);
      assert.deepEqual(walked, whole, `${sort}: keyset order`);
    }
  });

  await t.test('purchase columns are the same whichever way the page was chosen', async () => {
    const fields = (/** @type {any} */ s) => [s.set_number, s.acq_count, s.avg_purchase_price, s.purchase_total];
    /** @param {any[]} sets */
    const bySet = sets => Object.fromEntries(sets.map(s => [s.set_number, fields(s)]));
    // added_desc chooses the page first (LATERAL); price_desc sums every set before LIMIT.
    const lateral = bySet((await list('sort=added_desc&page=1&page_size=50')).body.sets);
    const grouped = bySet((await list('sort=price_desc&page=1&page_size=50')).body.sets);
    assert.deepEqual(lateral, grouped);
    assert.deepEqual(lateral[numbers[1]], [numbers[1], 1, 20, 40], 'two copies at 20 each');
  });

  await t.test('a cursor with another sort is refused', async () => {
    const r = await list('sort=name_asc&page_size=2&cursor=');
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.code, 'cursor_invalid');
  });
});
