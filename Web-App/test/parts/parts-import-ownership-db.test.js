/**
 * POST /sets/:setNumber/parts only imports sets in the own scope, for
 * their owner, and is throttled per account; an empty response from
 * Rebrickable is remembered briefly instead of asking again on every attempt.
 *
 * Counter-checks (measured 01.11.2026):
 *   A  findSetInScope() removed from the route (import for the asking
 *      account as before) → red: “a foreign set is not imported” and
 *      “the main account imports the sub-account's set for its owner”
 *   B  throttle removed → red: “at most 30 imports per hour per account”
 *   C  the marker `_leer` not read in allSetParts() → red: “an
 *      empty response is remembered” (two fetches instead of one)
 *   D  (14.11.2026) in importPartsForSet() again a catch that reports
 *      and delivers 0 (formerly importPartsForSet) → red: “a failed
 *      import is an error” (200 with count 0)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const sources = require('../helpers/sources');
const _req = sources.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

// Before loading the route: record import and Rebrickable fetch instead of running them.
/** @type {((string | number)[])[]} */
const importList = [];
/** @type {number[]} */
const fetches = [];
/**
 * @param {string} rel
 * @param {{ importParts: (_k: any, sn: any, uid: any) => Promise<{ count: number; pieces: number; }>; }} extra
 */
const replace = (rel, extra) => {
  const file = require.resolve(path.join(sources.DIST, rel));
  _req(rel);
  const loaded = /** @type {NodeJS.Module} */ (require.cache[file]);
  loaded.exports = Object.assign({}, loaded.exports, extra);
};
// Rebrickable set up at the wiring: every set of services asks via it.
sources.testSources(null, {
  fetchSetParts: async (/** @type {number} */ n) => {
    fetches.push(n);
    return { parts: /** @type {unknown[]} */ ([]), denied: false };
  },
});
replace('src/sets/setContentImport.js', {
  importParts: async (_k, /** @type {string} */ sn, /** @type {number} */ uid) => {
    if (sn.startsWith('TIK')) throw new Error('Rebrickable antwortet nicht');
    importList.push([sn, uid]);
    return { count: 3, pieces: 12 };
  },
});

const db = sources.testData();
const P = process.pid;

test('parts import only in scope', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  const names = [`ti_haupt_${P}`, `ti_unter_${P}`, `ti_fremd_${P}`];
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  /** User ids, as the database returns them. @type {number[]} */
  const ids = [];
  for (const n of names)
    ids.push(
      (
        await db.get(
          `INSERT INTO users (username, password_hash, is_active)
    VALUES ($1, 'x', true) RETURNING id`,
          [n],
        )
      ).id,
    );
  const [H, U, F] = ids;
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [H, U]);
  const SUB = `TIU${P}-1`,
    FOREIGN = `TIF${P}-1`,
    BROKEN = `TIK${P}-1`;
  await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1, $2), ($3, $4), ($1, $5)', [
    U,
    SUB,
    F,
    FOREIGN,
    BROKEN,
  ]);
  await db.run("DELETE FROM rate_limit_attempts WHERE key LIKE 'teile-import|%'");
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.run("DELETE FROM rate_limit_attempts WHERE key LIKE 'teile-import|%'").catch(() => {});
    await db.pool.end().catch(() => {});
  });

  /** @type {Record<string, unknown>} */
  const session = {};
  const { base } = testServer(_req, { session, t });
  /** @param {number} as @param {string} sn */
  const importIt = async (as, sn) => {
    session.userId = as;
    const r = await fetch(`${base}/api/v2/sets/${encodeURIComponent(sn)}/parts`, { method: 'POST' });
    return { status: r.status, body: await r.json() };
  };

  await t.test('a foreign set is not imported', async () => {
    const r = await importIt(H, FOREIGN);
    assert.equal(r.status, 404, JSON.stringify(r.body));
    assert.equal(r.body.code, 'set_not_found');
    assert.deepEqual(importList, []);
  });

  await t.test("the main account imports the sub-account's set for its owner", async () => {
    const r = await importIt(H, SUB);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { success: true, count: 3, pieces: 12 });
    assert.deepEqual(importList, [[SUB, U]]);
  });

  await t.test('a failed import is an error, not an empty list', async () => {
    const r = await importIt(H, BROKEN);
    assert.equal(r.status, 500, JSON.stringify(r.body));
    assert.equal(r.body.success, false);
    assert.equal(r.body.count, undefined);
    await db.run("DELETE FROM rate_limit_attempts WHERE key LIKE 'teile-import|%'");
  });

  await t.test('at most 30 imports per hour per account', async () => {
    const status = [];
    for (let i = 0; i < 30; i++) status.push((await importIt(U, SUB)).status);
    assert.deepEqual([...new Set(status)], [200], 'up to the limit every one goes through');
    const toMuch = await importIt(U, SUB);
    assert.equal(toMuch.status, 429);
    assert.equal(toMuch.body.code, 'too_many_requests');
    assert.equal((await importIt(F, FOREIGN)).status, 200, 'another account counts on its own');
  });

  await t.test('an empty response is remembered', async () => {
    const { allSetParts } = _req('src/catalog/rebrickableCatalog.js');
    const empty = `TIL${P}-1`;
    assert.deepEqual(await allSetParts(empty), []);
    assert.deepEqual(await allSetParts(empty), []);
    assert.deepEqual(fetches, [empty], 'the second question went to Rebrickable again');
  });
});
