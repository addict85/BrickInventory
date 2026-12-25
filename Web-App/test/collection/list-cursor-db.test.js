/**
 * Minifigs, manual minifigs, the wanted list and the finance lists page by cursor as well as by page
 * number: a cursor walk yields the same rows in the same order as one whole page, and a row removed
 * between two pages neither repeats nor skips one. Without `cursor` the answer carries no next_cursor.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  groupedMinifigs(): HAVING afterKey() dropped (every page starts at the top) → red: “a cursor walk …”
 *      (minifigs)
 *   E  (25.12.2026) groupedMinifigs(): the page joined without the source → red: “a page of figures …”
 *      (a page of one brings the set figure and the manual one of the same number)
 * Counter-checks (planned, verify in test phase):
 *   B  FIG_KEY_COLUMNS without m.source (equal number as set and manual figure) → red: the same test
 *   C  pageByCursor(): start = c.at always (no lookup of the last row) → red: “a removed row …”
 *   D  pageByCursor() returns pageFrom() for cursor '' → red: “a cursor walk …” (wanted, finance)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsMinifig, holdsSet } = require('../helpers/inventory');

test('list cursor pages', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const NAME = `lc-${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
      [NAME],
    )
  ).id;
  const sets = Array.from({ length: 7 }, (_, i) => `lc${P}${i}-1`);
  for (const [i, sn] of sets.entries()) {
    await holdsSet(db, uid, sn, 1, { price: 10 + i });
    await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, $2, 'N'), ($1, $2, 'U')`, [
      uid,
      `w${sn}`,
    ]);
  }
  // Seven manual figures and one figure both from a set and manual: two groups with the same number.
  for (let i = 0; i < 7; i++) await holdsMinifig(db, uid, `lcfig${P}-${i}`, { quantity: 1 + i });
  await holdsMinifig(db, uid, `lcfig${P}-0`, { setNumber: sets[0] });
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  const get = async (/** @type {string} */ path) => {
    const r = await fetch(`${base}${path}`);
    return { status: r.status, body: /** @type {any} */ (await r.json()) };
  };

  const LISTS = [
    {
      path: '/api/v2/minifigs?page_size=500',
      field: 'figs',
      id: (/** @type {any} */ r) => `${r.fig_number}|${r.source}`,
    },
    { path: '/api/v2/minifigs/manual?page_size=500', field: 'figs', id: (/** @type {any} */ r) => String(r.id) },
    {
      path: '/api/v2/wanted?page_size=500',
      field: 'item',
      id: (/** @type {any} */ r) => `${r.set_number}|${r.condition}`,
    },
    { path: '/api/v2/finance/valuation?page_size=500', field: 'sets', id: (/** @type {any} */ r) => r.set_number },
    { path: '/api/v2/finance/pnl?page_size=500', field: 'sets', id: (/** @type {any} */ r) => r.set_number },
  ];

  /** @param {string} path @param {string} field @param {(r: any) => string} id @param {() => Promise<unknown>} [between] */
  const walk = async (path, field, id, between) => {
    const out = [];
    let cursor = '';
    for (let i = 0; i < 20 && cursor !== null; i++) {
      const r = await get(`${path.replace('page_size=500', 'page_size=3')}&cursor=${encodeURIComponent(cursor)}`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      out.push(...r.body[field].map(id));
      cursor = r.body.next_cursor;
      if (i === 0 && between) await between();
    }
    return out;
  };

  await t.test('a cursor walk yields the order of the whole list', async () => {
    for (const { path, field, id } of LISTS) {
      const whole = (await get(path)).body[field].map(id);
      assert.ok(whole.length >= 7, `${path}: test data present`);
      assert.deepEqual(await walk(path, field, id), whole, path);
    }
  });

  await t.test('a page of figures carries the rows of the unpaged list', async () => {
    const whole = (await get('/api/v2/minifigs')).body.figs;
    assert.equal(whole.length, 8);
    const pages = [];
    for (let i = 1; i <= whole.length; i++)
      pages.push(...(await get(`/api/v2/minifigs?page=${i}&page_size=1`)).body.figs);
    assert.deepEqual(pages, whole);
  });

  await t.test('a removed row neither repeats nor skips one', async () => {
    const path = '/api/v2/wanted?page_size=500&sort=num_asc';
    const id = (/** @type {any} */ r) => `${r.set_number}|${r.condition}`;
    const before = (await get(path)).body.item.map(id);
    const walked = await walk(path, 'item', id, () =>
      db.run(`DELETE FROM wanted WHERE user_id = $1 AND set_number = $2 AND condition = 'N'`, [uid, `w${sets[0]}`]),
    );
    // The removed row came on the first page; OFFSET pages would now skip the first row of page two.
    assert.deepEqual(walked, before);
  });

  await t.test('a foreign cursor is refused, no cursor means no next_cursor', async () => {
    for (const { path } of LISTS) {
      const bad = await get(`${path}&cursor=bm9wZQ`);
      assert.equal(bad.status, 400, `${path}: ${JSON.stringify(bad.body)}`);
      assert.equal(bad.body.code, 'cursor_invalid');
      assert.equal((await get(path.replace('page_size=500', 'page=2&page_size=3'))).body.next_cursor, undefined, path);
    }
  });
});
