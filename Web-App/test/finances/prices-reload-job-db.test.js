/**
 * „Fetch missing prices“ (src/jobQueue/service.ts rememberPricesBefore): per account and
 * currency at most one job stands open that takes in new items — even with
 * concurrent valuations. If one runs, at most one follow-up job is added,
 * and the running one can still go back (postponed, failed, interrupted)
 * without failing on the unique key. Plus the progress in the worker.
 *
 * Counter-checks (measured on 13.11.2026, each on its own, dist rebuilt):
 *   A  in rememberPricesBefore again one key per item list (hash) → red: “per
 *      account and currency one open job” (two open ones) and “concurrent …”
 *   B  in enqueueList() (src/jobQueue/repository/jobs.ts) `DO UPDATE …` replaced by `DO NOTHING` → red:
 *      “per account and currency …” (the new items are missing)
 *   C  in setMoved again fixed 'pending' instead of OFFEN_ODER_ERSETZT → red:
 *      “the running one goes back while its follow-up job waiting” (23505)
 *   D  the same in giveBack → red: the same test (23505 when giving back)
 *   E  `waiting = false` removed in belegeAuftrag → red: “postponed waiting, no longer occupies”
 *   F  Math.floor removed in setProgress → red: “progress in whole numbers …” (5.532)
 *   G  in progressChain `.then(melde, melde)` again `.then(melde)` → red: the same test
 *      (the report after the failed one fails too)
 *
 * As in operation: a valuation queues prices in the account (asAccount), test data
 * is written and read by the owner role.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, asAccount } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');

/** @param {number} n */
const set = n => ({ kind: 'set', number: `${n}-1`, condition: 'N' });

test('fetch missing prices: one job per account and currency', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const NAME = `pna-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  const D_ = _req('src/jobQueue/service.js');
  const { rememberPricesBefore } = _req('src/finances/priceItems.js');
  const D = { ...D_, rememberPricesBefore: (/** @type {number} */ n) => asAccount(uid, () => rememberPricesBefore(n)) };
  const repo = require('../helpers/sources').testArea('jobQueue').jobs;
  const { createWorker } = _req('jobs/jobWorker.js');
  const clear = () => db.run(`DELETE FROM jobs WHERE type = 'price_refresh'`);
  const lines = () =>
    db.all(
      `SELECT id::text AS id, status, waiting, payload->'items' AS items, payload->>'currency' AS currency
         FROM jobs WHERE type = 'price_refresh' AND user_id = $1 ORDER BY id`,
      [uid],
    );
  t.after(async () => {
    await clear();
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await require('../helpers/sources')
      .testArea('jobQueue')
      .db.notification.close()
      .catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await clear();

  await t.test('per account and currency one open job that takes in new items', async () => {
    const a = await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(1), set(2)] });
    const b = await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(2), set(3)] });
    assert.equal(b, a, 'a second list queued a second job');
    await D.rememberPricesBefore({ user_id: uid, currency: 'EUR', items: [set(9)] });
    const row = await lines();
    assert.deepEqual(
      row.map(x => [x.currency, x.status, x.items.map((/** @type {{ number: unknown }} */ p) => p.number)]),
      [
        ['CHF', 'pending', ['1-1', '2-1', '3-1']],
        ['EUR', 'pending', ['9-1']],
      ],
    );
  });

  await t.test('at most 2000 items, the older ones first', async () => {
    await clear();
    /** @param {number} from @param {number} n */
    const many = (from, n) => Array.from({ length: n }, (_, i) => set(from + i));
    await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: many(0, 1500) });
    await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: many(1000, 1500) });
    const [row] = await lines();
    assert.equal(row.items.length, 2000);
    assert.deepEqual([row.items[0].number, row.items[1999].number], ['0-1', '1999-1']);
  });

  await t.test('concurrent valuations still enqueue only one', async () => {
    await clear();
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(100 + i), set(200)] }),
      ),
    );
    const row = await lines();
    assert.equal(row.length, 1, `${row.length} open jobs`);
    assert.equal(row[0].items.length, 9);
  });

  await t.test('while one runs, at most one follow-up job is added', async () => {
    await clear();
    await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(1)] });
    const run = await repo.claimJob(['price_refresh'], 60);
    assert.ok(run);
    await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(2)] });
    await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(3)] });
    assert.deepEqual(
      (await lines()).map(x => [x.status, x.items.length]),
      [
        ['running', 1],
        ['pending', 2],
      ],
    );
  });

  await t.test('the running one goes back while its follow-up job waiting', async () => {
    const until = new Date(Date.now() + 6 * 3600_000);
    for (const back of [
      (/** @type {unknown} */ a) => D.moved(a, until, 'BrickLink-Tageskontingent erschöpft', false),
      (/** @type {unknown} */ a) => D.failed(a, 'Quelle weg'),
      (/** @type {unknown} */ a) => repo.giveBack(a),
    ]) {
      await clear();
      await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(1)] });
      const run = await repo.claimJob(['price_refresh'], 60);
      const sequence = await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(1), set(2)] });
      await back(run);
      const row = await lines();
      assert.deepEqual(
        row.map(x => [x.id, x.status]),
        [
          [run.id, 'cancelled'],
          [sequence, 'pending'],
        ],
      );
    }
  });

  await t.test('postponed waiting, no longer occupies', async () => {
    await clear();
    await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(1)] });
    const run = await repo.claimJob(['price_refresh'], 60);
    await D.moved(run, new Date(Date.now() - 1000), 'BrickLink-Tageskontingent erschöpft', false);
    assert.deepEqual(
      (await lines()).map(x => [x.status, x.waiting]),
      [['pending', true]],
    );
    await repo.claimJob(['price_refresh'], 60);
    assert.deepEqual(
      (await lines()).map(x => [x.status, x.waiting]),
      [['running', false]],
    );
  });

  await t.test('progress in whole numbers, and a failed report does not stop the following ones', async () => {
    await clear();
    const id = await D.rememberPricesBefore({ user_id: uid, currency: 'CHF', items: [set(1)] });
    const state = () => db.get('SELECT progress FROM jobs WHERE id = $1', [id]).then(r => r.progress);
    /** @type {unknown[]} */
    const seen = [];
    const w = createWorker(require('../helpers/sources').testServices().jobQueue, {
      price_refresh: {
        run: async (/** @type {unknown} */ _n, /** @type {{ progress: (p: unknown) => Promise<unknown> }} */ k) => {
          await k.progress({ done: 5.532, total: 8 });
          seen.push(await state());
          // BigInt cannot be written as JSON: this one report fails.
          await assert.rejects(k.progress({ done: 6, large: 1n }));
          seen.push(await k.progress({ done: 7, total: 8 }));
          seen.push(await state());
        },
      },
    });
    assert.equal(await w.processOne(), true);
    assert.deepEqual(seen, [{ done: 5, total: 8 }, true, { done: 7, total: 8 }]);
    assert.equal((await lines())[0].status, 'done');
  });
});
