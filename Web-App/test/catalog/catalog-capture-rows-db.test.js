/**
 * A capture row (rb_sets.source 'api': a placeholder or a set fetched for one account) exists because
 * some account recorded the number. Only that account's scope sees it in /sets/info and the catalog;
 * for everyone else the number answers like one nobody ever captured.
 *
 * Counter-checks (17.12.2026, each alone):
 *   A  setInfoForAccount() again only hides placeholders (`master.captured` ignored) → red: “another
 *      account: /sets/info …” (name and in_catalog of the filled capture row)
 *   B  catalogWhere() without the CAPTURE condition → red: “another account: the catalog …” (total 1)
 *   C  catalogRow() again `NOT placeholder` instead of `NOT CAPTURE` → red: the same test (the detail
 *      of the capture row is served)
 *   D  heldInScope() always false → red: “the capturing account …” (its own set is missing)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

test('capture rows stay with the account that caused them', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const P = process.pid;
  const OWNER = `cap-owner-${P}`,
    OTHER = `cap-other-${P}`;
  // A number from the test's own range: the CSV never lists it.
  const SET = `8${String(P).padStart(6, '0').slice(-6)}-1`;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[OWNER, OTHER]]);
  /** @type {Record<string, number>} */
  const uid = {};
  for (const n of [OWNER, OTHER])
    uid[n] = (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
        [n],
      )
    ).id;
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, num_parts, source) VALUES ($1, 'Gefangenes Set', 2021, 321, 'api')
     ON CONFLICT (set_num) DO UPDATE SET name = 'Gefangenes Set', year = 2021, num_parts = 321, source = 'api'`,
    [SET],
  );
  await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1, $2)', [uid[OWNER], SET]);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid[OWNER], uid[OTHER]]]).catch(() => {});
    await db.run('DELETE FROM rb_sets WHERE set_num = $1', [SET]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const as = (/** @type {string} */ name) => {
    const { base } = testServer(_req, { session: { userId: uid[name], username: name }, t });
    return async (/** @type {string} */ path) => {
      const r = await fetch(`${base}/api/v2${path}`);
      return { status: r.status, body: /** @type {any} */ (await r.json()) };
    };
  };
  const owner = as(OWNER),
    other = as(OTHER);
  const q = encodeURIComponent(SET.slice(0, -2));

  await t.test('the capturing account sees its set in /sets/info and the catalog', async () => {
    const info = await owner(`/sets/info/${SET}`);
    assert.equal(info.status, 200, JSON.stringify(info.body));
    assert.deepEqual([info.body.name, info.body.in_catalog, info.body.year], ['Gefangenes Set', true, 2021]);
    const list = await owner(`/catalog/sets?q=${q}`);
    assert.equal(list.body.total, 1, JSON.stringify(list.body));
    assert.deepEqual(
      list.body.sets.map((/** @type {{ set_number: string, owned: boolean }} */ s) => [s.set_number, s.owned]),
      [[SET, true]],
    );
    const years = await owner(`/catalog/year-distribution?q=${q}`);
    assert.deepEqual(years.body.years, [{ year: 2021, n: 1 }]);
  });

  await t.test('another account: /sets/info and the catalog answer as for a never captured number', async t2 => {
    // Without a key the detail answers from the server's tables alone, never from Rebrickable.
    testSources(t2, { getRbKey: async () => /** @type {string | null} */ (null) });
    const info = await other(`/sets/info/${SET}`);
    assert.equal(info.status, 200, JSON.stringify(info.body));
    assert.deepEqual(
      [info.body.set_number, info.body.name, info.body.in_catalog, info.body.year],
      [SET, SET, false, undefined],
    );
    const list = await other(`/catalog/sets?q=${q}`);
    assert.deepEqual([list.body.total, list.body.sets], [0, []]);
    const years = await other(`/catalog/year-distribution?q=${q}`);
    assert.deepEqual(years.body.years, []);
    const detail = await other(`/catalog/sets/${SET}`);
    assert.equal(detail.body.set ?? null, null, JSON.stringify(detail.body));
    assert.doesNotMatch(JSON.stringify(detail.body), /Gefangenes Set/);
  });
});
