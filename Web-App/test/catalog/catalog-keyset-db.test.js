/**
 * The catalog pages by cursor as well as by page number: a keyset walk yields the same sets in the same
 * order as OFFSET pages for every sort, years and part counts that are NULL or equal included. The total
 * is counted on the first page and carried by the cursor; `with_total=1` counts again.
 *
 * Counter-checks (17.12.2026, each alone):
 *   A  afterKey(): after a NULL value every column `FALSE`, also a descending one → red: “a keyset walk …”
 *      (parts_desc: keyset order)
 *   B  afterKey(): the ascending `OR … IS NULL` removed → red: the same test (year_asc: keyset order)
 *   C  keysetRequest() ignores with_total → red: “with_total=1 counts again …”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

const SORTS = ['year_desc', 'year_asc', 'name_asc', 'num_asc', 'parts_desc', 'parts_asc'];

test('catalog keyset pages', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const NAME = `ks-${P}`;
  const TAG = `Keyset${P}`;
  // Two equal years, one without; two without a part count; names repeat.
  const ROWS = [
    [`ks${P}a-1`, `${TAG} Alpha`, 2020, 100],
    [`ks${P}b-1`, `${TAG} Alpha`, 2020, null],
    [`ks${P}c-1`, `${TAG} Beta`, null, 50],
    [`ks${P}d-1`, `${TAG} Gamma`, 2018, null],
    [`ks${P}e-1`, `${TAG} Delta`, 2022, 50],
  ];
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [NAME],
    )
  ).id;
  const numbers = ROWS.map(r => r[0]).concat(`ks${P}f-1`);
  for (const [sn, name, year, parts] of ROWS)
    await db.run(
      `INSERT INTO rb_sets (set_num, name, year, num_parts, source) VALUES ($1, $2, $3, $4, 'csv')
       ON CONFLICT (set_num) DO UPDATE SET name = $2, year = $3, num_parts = $4, source = 'csv'`,
      [sn, name, year, parts],
    );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.run('DELETE FROM rb_sets WHERE set_num = ANY($1)', [numbers]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  const get = async (/** @type {string} */ query) => {
    const r = await fetch(`${base}/api/v2/catalog/sets?q=${TAG}&${query}`);
    return { status: r.status, body: /** @type {any} */ (await r.json()) };
  };

  await t.test('a keyset walk yields the OFFSET order for every sort', async () => {
    for (const sort of SORTS) {
      const whole = (await get(`sort=${sort}&page_size=50`)).body.sets.map((/** @type {any} */ s) => s.set_number);
      assert.equal(whole.length, ROWS.length, sort);
      const walked = [];
      let cursor = '';
      for (let i = 0; i < 10 && cursor !== null; i++) {
        const r = await get(`sort=${sort}&page_size=2&cursor=${encodeURIComponent(cursor)}`);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.total, ROWS.length, `${sort}: total on keyset page ${i + 1}`);
        walked.push(...r.body.sets.map((/** @type {any} */ s) => s.set_number));
        cursor = r.body.next_cursor;
      }
      assert.deepEqual(walked, whole, `${sort}: keyset order`);
    }
  });

  await t.test('with_total=1 counts again, the cursor alone carries the first count', async () => {
    const first = await get('sort=num_asc&page_size=2&cursor=');
    await db.run(`INSERT INTO rb_sets (set_num, name, year, num_parts, source) VALUES ($1, $2, 2023, 10, 'csv')`, [
      `ks${P}f-1`,
      `${TAG} Epsilon`,
    ]);
    const cursor = encodeURIComponent(first.body.next_cursor);
    assert.equal((await get(`sort=num_asc&page_size=2&cursor=${cursor}`)).body.total, ROWS.length);
    assert.equal((await get(`sort=num_asc&page_size=2&cursor=${cursor}&with_total=1`)).body.total, ROWS.length + 1);
  });

  await t.test('a foreign cursor is refused', async () => {
    const r = await get('sort=num_asc&page_size=2&cursor=bm9wZQ');
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.code, 'cursor_invalid');
  });

  await t.test('without a cursor the page carries no next_cursor (older clients unchanged)', async () => {
    const r = await get('sort=num_asc&page=2&page_size=2');
    assert.equal(r.body.next_cursor, undefined);
    assert.equal(r.body.total, ROWS.length + 1);
  });
});
