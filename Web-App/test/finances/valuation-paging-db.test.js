/**
 * A large valuation page by page: every page belongs to one calculation and later pages do not value the whole
 * collection again, unless a price or a purchase changed in between. The whole list in one answer stays for apps
 * and announces its end; a browser that names no page gets the first one.
 *
 * Counter-checks (each alone):
 *   A  pagedLists never filled (valueSets) → red: “later pages …” (as many statements as the first)
 *   B  the version left out of the key → red: “a purchase between two pages …” (the old sums)
 *   C  the viewer and the scope left out of the key → red: “another account …” (the neighbour's sets)
 *   D  announceLegacy() without the browser's page → red: “a browser …” (all rows)
 *   E  `legacy` taken off GET /finance/valuation (src/contract/finances.ts) → red: “an app …” (no Sunset)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

const SETS = 620;

test('a large valuation page by page', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  /** An account with sets of one price, in the shape of a long collection. @param {string} name @param {number} price */
  const collection = async (name, price) => {
    const uid = (
      await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [`${name}${P}`])
    ).id;
    await db.run(
      `INSERT INTO sets (user_id, set_number) SELECT $1, 'VP${P}' || g || '-1' FROM generate_series(1, ${SETS}) g`,
      [uid],
    );
    await db.run(
      `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price)
       SELECT $1, 'VP${P}' || g || '-1', 1, $2 FROM generate_series(1, ${SETS}) g`,
      [uid, price],
    );
    return uid;
  };
  const [uid, neighbour] = [await collection('vpa', 10), await collection('vpb', 20)];
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price)
     SELECT 'VP${P}' || g || '-1', 'N', 'CHF', 30, 30, 30, 30 FROM generate_series(1, ${SETS}) g`,
  );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, neighbour]]);
    await db.run('DELETE FROM price_cache WHERE set_number LIKE $1', [`VP${P}%`]);
    await db.pool.end().catch(() => {});
  });
  const servers = {
    own: testServer(_req, { session: { userId: uid }, t }).base,
    other: testServer(_req, { session: { userId: neighbour }, t }).base,
  };
  /** @param {string} query @param {keyof typeof servers} [who] @param {Record<string, string>} [headers] */
  const ask = async (query, who = 'own', headers = {}) => {
    const r = await fetch(`${servers[who]}/api/v2/finance/valuation?${query}`, { headers });
    const body = /** @type {any} */ (await r.json());
    assert.equal(r.status, 200, JSON.stringify(body).slice(0, 300));
    return {
      body,
      statements: Number(r.headers.get('x-query-count')),
      sunset: r.headers.get('sunset'),
      deprecation: r.headers.get('deprecation'),
    };
  };
  const numbers = (/** @type {any} */ body) => body.sets.map((/** @type {any} */ s) => s.set_number);
  const cursorOf = (/** @type {any} */ body) => `cursor=${encodeURIComponent(body.next_cursor)}`;

  await t.test('later pages belong to the first and cost less', async () => {
    // Once before, so the first page below does nothing the later ones would not have to do as well.
    await ask('cursor=&page_size=250');
    const first = await ask('cursor=&page_size=250');
    const second = await ask(`${cursorOf(first.body)}&page_size=250`);
    const third = await ask(`${cursorOf(second.body)}&page_size=250`);
    assert.equal(third.body.next_cursor, null);
    const seen = [first, second, third].flatMap(p => numbers(p.body));
    assert.equal(new Set(seen).size, SETS);
    assert.equal(seen.length, SETS);
    for (const p of [second, third]) {
      assert.deepEqual(p.body.totals, first.body.totals);
      assert.ok(p.statements < first.statements, `${p.statements} statements, first page ${first.statements}`);
    }
  });

  await t.test('another account pages through its own sets', async () => {
    const own = await ask('cursor=&page_size=250');
    const other = await ask('cursor=&page_size=250', 'other');
    const next = await ask(`${cursorOf(own.body)}&page_size=250`);
    const nextOther = await ask(`${cursorOf(other.body)}&page_size=250`, 'other');
    assert.equal(Number(next.body.sets[0].purchase_price), 10);
    assert.equal(Number(nextOther.body.sets[0].purchase_price), 20);
  });

  await t.test('a purchase between two pages counts on the next one', async () => {
    const first = await ask('cursor=&page_size=250');
    await db.run('UPDATE set_acquisitions SET quantity = 2 WHERE user_id = $1 AND set_number = $2', [
      uid,
      numbers(first.body)[0],
    ]);
    const second = await ask(`${cursorOf(first.body)}&page_size=250`);
    assert.equal(second.body.value_total, first.body.value_total + 30);
  });

  await t.test('a browser that names no page gets the first one', async () => {
    const r = await ask('');
    assert.deepEqual([r.body.sets.length, r.body.total, r.body.page_size], [500, SETS, 500]);
    assert.equal(r.sunset, null);
  });

  await t.test('an app still gets the whole list, with its end', async () => {
    const whole = await ask('', 'own', { 'x-app-api': '4' });
    assert.equal(whole.body.sets.length, SETS);
    assert.ok(Date.parse(String(whole.sunset)) > 0);
    assert.match(String(whole.deprecation), /^@\d+$/);
    const page = await ask('page_size=100', 'own', { 'x-app-api': '4' });
    assert.deepEqual([page.body.sets.length, page.sunset], [100, null]);
  });
});
