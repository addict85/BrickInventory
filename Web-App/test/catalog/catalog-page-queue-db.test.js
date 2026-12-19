/**
 * Catalog pages of one account queue for the database pool: two run, eight wait without a connection,
 * anything beyond gets 429 instead of holding the pool for everyone else.
 *
 * Counter-checks (measured red here, one change each, reverted afterwards):
 *   A  pageQueue removed from GET /catalog/sets (routes/api/catalog.ts) → red: “beyond the waiting room: 429”
 *   B  the release in queueForPage() only counts down instead of passing the slot on → red: “a waiting page
 *      runs as soon as a slot frees”
 *   C  queueForPage() keyed by one constant instead of the account → red: “another account does not wait”
 *
 * REQUIRE_DB=1.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const { queueForPage, PAGE_QUEUE } = _req('src/http/accountLimit.js');

/** @param {number} ms */
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** @param {string} name */
async function account(name) {
  await db.run(`DELETE FROM users WHERE username=$1`, [name]);
  return (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [name])).id;
}

/** Occupies every running slot and the whole waiting room of the account; returns the releases.
 * @param {number} uid
 */
async function fill(uid) {
  const running = await Promise.all(Array.from({ length: PAGE_QUEUE.running }, () => queueForPage(uid)));
  const waiting = Array.from({ length: PAGE_QUEUE.waiting }, () => queueForPage(uid));
  await sleep(10);
  return { running, waiting };
}

/** @param {Awaited<ReturnType<typeof fill>>} releases */
async function empty({ running, waiting }) {
  for (const free of running) free();
  for (const w of waiting) (await w)();
}

test('catalog pages queue per account', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run(`INSERT INTO rb_themes (id,name,parent_id) VALUES (1,'T',NULL) ON CONFLICT DO NOTHING`);
  await db.run(`INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts)
                SELECT 'PQ'||g||'-1', 'S'||g, 2020, 1, 100 FROM generate_series(1,120) g ON CONFLICT DO NOTHING`);
  const uid = await account(`pq-${process.pid}`);
  const other = await account(`pq2-${process.pid}`);
  t.after(async () => {
    await db.run(`DELETE FROM users WHERE id = ANY($1)`, [[uid, other]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  const page = (b = base) => fetch(`${b}/api/v2/catalog/sets?sort=year_desc&page=2&page_size=60`);

  await t.test('beyond the waiting room: 429', async () => {
    const held = await fill(uid);
    const r = await page();
    await r.body?.cancel();
    assert.equal(r.status, 429);
    await empty(held);
    const ok = await page();
    assert.equal(ok.status, 200, 'with the queue empty the page loads');
    assert.equal((await ok.json()).sets.length, 60);
  });

  await t.test('a waiting page runs as soon as a slot frees', async () => {
    const running = await Promise.all(Array.from({ length: PAGE_QUEUE.running }, () => queueForPage(uid)));
    let answered = false;
    const pending = page().then(r => {
      answered = true;
      return r;
    });
    await sleep(300);
    assert.equal(answered, false, 'the third page waits while two run');
    running[0]();
    const r = await pending;
    await r.body?.cancel();
    assert.equal(r.status, 200);
    running[1]();
  });

  await t.test('another account does not wait', async () => {
    const held = await fill(uid);
    const { base: otherBase } = testServer(_req, { session: { userId: other }, t });
    const r = await page(otherBase);
    await r.body?.cancel();
    assert.equal(r.status, 200);
    await empty(held);
  });
});
