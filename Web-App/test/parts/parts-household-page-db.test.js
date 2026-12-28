/**
 * GET /parts of a household from the summary: one row per part and colour with the quantities of all accounts,
 * the same rows page by page (offset and cursor) as in one piece, and the total of all groups on every page.
 *
 * Counter-checks (each alone):
 *   A  householdPage() joining the page's keys without the filter of the list → red: “a filter applies …” (the
 *      quantity counts the row of the other category as well)
 *   B  the total taken from the number of rows on the page → red: “page by page …”
 *   C  kinds() without the parts recorded one by one → red: “the statistics count each kind once”
 *   D  the candidates of a page filtered by row instead of by group → red: “accounts that name …” (a group
 *      sorts by the name of one account alone)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const summary = _req('src/parts/summary.js');
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet, holdsPart } = require('../helpers/inventory');

test('the parts list of a household from the summary', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const part = (/** @type {number} */ i) => `ph${P}n${i}`;
  const user = async (/** @type {string} */ name) =>
    (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [`${name}${P}`])).id;
  const [main, sub] = [await user('phm'), await user('phs')];
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [main, sub]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[main, sub]]);
    await db.run('DELETE FROM set_parts WHERE set_number LIKE $1', [`PH${P}%`]);
    await db.pool.end().catch(() => {});
  });
  // Both hold parts 0 to 6, the main account 7 to 9 alone; the quantities differ.
  await holdsSet(db, main, `PH${P}1-1`, 1);
  await holdsSet(db, sub, `PH${P}2-1`, 2);
  for (let i = 0; i < 10; i++)
    await holdsPart(db, main, part(i), { setNumber: `PH${P}1-1`, colorId: i % 3, quantity: 1 + i });
  for (let i = 0; i < 7; i++)
    await holdsPart(db, sub, part(i), { setNumber: `PH${P}2-1`, colorId: i % 3, quantity: 10 });
  for (const id of [main, sub]) await summary.rebuildNow(id);
  const { base } = testServer(_req, { session: { userId: main }, t });
  /** @returns {Promise<any>} */
  const list = async (/** @type {string} */ query) =>
    (await fetch(`${base}/api/v2/parts?exclude_manual=1&with_sets=1&${query}`)).json();

  for (const order of ['color', 'name', 'quantity', 'category'])
    await t.test(`page by page as in one piece, by ${order}`, async () => {
      const whole = await list(`order=${order}&page=1&page_size=100`);
      assert.equal(whole.source, 'summary');
      assert.equal(whole.total, 10);
      assert.deepEqual(
        Object.fromEntries(whole.parts.map((/** @type {any} */ p) => [p.part_number, p.total_quantity])),
        Object.fromEntries(Array.from({ length: 10 }, (_, i) => [part(i), 1 + i + (i < 7 ? 20 : 0)])),
      );
      const byOffset = [];
      for (let page = 1; page <= 4; page++) {
        const r = await list(`order=${order}&page=${page}&page_size=3`);
        assert.equal(r.total, 10);
        byOffset.push(...r.parts);
      }
      assert.deepEqual(byOffset, whole.parts);
      const byCursor = [];
      let cursor = '';
      do {
        const r = await list(`order=${order}&page_size=3&with_total=1&cursor=${encodeURIComponent(cursor)}`);
        assert.equal(r.total, 10);
        byCursor.push(...r.parts);
        cursor = r.next_cursor;
      } while (cursor);
      assert.deepEqual(byCursor, whole.parts);
      const beyond = await list(`order=${order}&page=9&page_size=3`);
      assert.deepEqual([beyond.parts, beyond.total], [[], 10]);
    });

  await t.test('accounts that name a part and its colour differently get the same pages', async () => {
    // Three parts share the main account's smallest colour; their smallest names, in the opposite order, lie with
    // the other account under a later colour. One name and one colour are missing.
    await db.run(
      `UPDATE parts_summary p
          SET color_name = CASE WHEN n = 9 THEN NULL ELSE chr(CASE WHEN user_id = $1 THEN 97 ELSE 98 END + n / 3) END,
              part_name = CASE WHEN user_id = $1 THEN chr(122 - n) WHEN n = 6 THEN NULL ELSE chr(97 + n) END
         FROM (SELECT i AS n, $2 || i AS k FROM generate_series(0, 9) i) parts
        WHERE p.part_key = parts.k AND p.user_id = ANY($3)`,
      [main, `ph${P}n`, [main, sub]],
    );
    for (const order of ['color', 'name']) {
      const whole = await list(`order=${order}&page=1&page_size=100`);
      for (const size of [1, 2, 3, 7]) {
        const pages = [];
        for (let page = 1; page <= Math.ceil(10 / size); page++)
          pages.push(...(await list(`order=${order}&page=${page}&page_size=${size}`)).parts);
        assert.deepEqual(pages, whole.parts, `${order}, ${size} per page`);
      }
    }
  });

  await t.test('a filter applies to the rows summed up as well', async () => {
    await db.run(`UPDATE parts_summary SET category_name = 'Mine' WHERE user_id = $1 AND part_key LIKE $2`, [
      main,
      `ph${P}n%`,
    ]);
    const r = await list('page=1&page_size=100&category=Mine');
    assert.equal(r.total, 10);
    const first = r.parts.find((/** @type {any} */ p) => p.part_number === part(0));
    assert.equal(first.total_quantity, 1);
  });

  await t.test('the statistics count each kind once', async () => {
    await holdsPart(db, main, `ph${P}loose`, { colorId: 7, quantity: 4 });
    for (const id of [main, sub]) await summary.rebuildNow(id);
    const { stats, ...rest } = await (await fetch(`${base}/api/v2/parts/stats`)).json();
    const s = stats ?? rest;
    assert.deepEqual([s.unique_parts, s.unique_colors, s.total_parts, s.manual_parts], [11, 4, 55 + 140, 4]);
  });
});
