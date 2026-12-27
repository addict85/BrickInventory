/**
 * A parts search with the typed German text and its English translation (`search`, `search_also`) finds an own
 * German name and the catalog's English one: in the manual parts, in the summary and in a set's live list.
 *
 * Counter-checks (26.12.2026, each alone):
 *   A  partsSearch() reads only f.searchAlso where both are given (as the client's replaced text did) → red:
 *      “manual parts …” (the own German name missing)
 *   B  partsFilter() without `searchAlso` → red: “set parts …” (the English catalog name missing)
 *   C  searchPageWithTotal() counts its page instead of the matches → red: “the summary …” (total 1)
 *   D  summarySearch() without lower() → red: “the summary …” (typed in capitals, nothing is found)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { holdsSet, holdsPart } = require('../helpers/inventory');

test('parts search in both languages', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const NAME = `psearch-${P}`,
    SN = `PS${P}-1`;
  const [OWN, CATALOG, OTHER] = [`so${P}`, `sc${P}`, `sx${P}`];
  await db.run('DELETE FROM users WHERE username=$1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [NAME])).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id=$1', [uid]);
    await db.run('DELETE FROM set_parts WHERE set_number=$1', [SN]);
    await db.run('DELETE FROM part_catalog WHERE part_number = ANY($1)', [[OWN, CATALOG, OTHER]]);
    await db.pool.end().catch(() => {});
  });
  await db.run(
    `INSERT INTO part_catalog (part_number, part_name) VALUES ($1, 'Brick 2 x 4'), ($2, 'Tile 1 x 1')
     ON CONFLICT (part_number) DO NOTHING`,
    [CATALOG, OTHER],
  );
  await db.run(`INSERT INTO part_custom (user_id, part_number, part_name) VALUES ($1, $2, 'Stein vom Flohmarkt')`, [
    uid,
    OWN,
  ]);
  await holdsSet(db, uid, SN, 1);
  for (const nr of [OWN, CATALOG, OTHER]) {
    await holdsPart(db, uid, nr, { setNumber: SN, colorId: 4, quantity: 1 });
    await holdsPart(db, uid, nr, { colorId: 5, quantity: 2 });
  }
  const { base } = testServer(_req, { session: { userId: uid, username: NAME }, t });
  const numbers = async (/** @type {string} */ query) => {
    const r = await fetch(`${base}/api/v2/${query}`);
    assert.equal(r.status, 200, query);
    const body = /** @type {any} */ (await r.json());
    return {
      source: body.source,
      total: body.total,
      found: body.parts.map((/** @type {any} */ p) => p.part_number).sort(),
    };
  };
  const both = [CATALOG, OWN].sort();

  await t.test('manual parts: the typed name and the catalog’s', async () => {
    const r = await numbers('parts/manual?search=stein&search_also=brick&page=1&page_size=50');
    assert.deepEqual([r.found, r.total], [both, 2]);
    // An app that sends one text gets what it always got.
    assert.deepEqual((await numbers('parts/manual?search=brick')).found, [CATALOG]);
  });

  await t.test('set parts: live by set, and from the summary', async () => {
    assert.deepEqual((await numbers(`parts?set_number=${SN}&search=stein&search_also=brick`)).found, both);
    await _req('src/parts/summary.js').rebuildNow(uid);
    const r = await numbers('parts?exclude_manual=1&search=stein&search_also=brick');
    assert.deepEqual([r.source, r.found, r.total], ['summary', both, 2]);
  });

  await t.test('the summary names all matches on every page, whatever the case', async () => {
    const page = async (/** @type {number} */ n) => {
      const r = await numbers(`parts?exclude_manual=1&search=STEIN&search_also=Brick&page=${n}&page_size=1`);
      return [r.source, r.found.length, r.total];
    };
    assert.deepEqual(
      [await page(1), await page(2), await page(3)],
      [
        ['summary', 1, 2],
        ['summary', 1, 2],
        ['summary', 0, 2],
      ],
    );
  });
});
