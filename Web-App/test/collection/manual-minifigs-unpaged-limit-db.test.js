/**
 * The manual minifigures without page_size stop at the same limit as the other unpaged lists
 * (FIG_UNPAGED_LIMIT): a response must not hold an unbounded inventory. With page_size the page applies.
 *
 * Counter-check: in readManualMinifigs() the unpaged case back to `null` (no LIMIT) → red: “an unpaged list
 * stops at the limit” (5001 rows)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = S.testData();

const LIMIT = 5000;

test('manual minifigures without page_size stop at the unpaged limit', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `figs_unpaged_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(
    `INSERT INTO minifigs (user_id, fig_number, source) SELECT $1, 'fig-un' || g, 'manual' FROM generate_series(1, $2) g`,
    [uid, LIMIT + 1],
  );
  await db.run(
    `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity)
     SELECT $1, 'fig-un' || g, 1 FROM generate_series(1, $2) g`,
    [uid, LIMIT + 1],
  );
  const minifigs = S.testServices().minifigs;

  const unpaged = await S.asAccount(uid, () => minifigs.readManualMinifigs([uid], uid, {}));
  assert.equal(unpaged.length, LIMIT, 'an unpaged list stops at the limit');

  const page = await S.asAccount(uid, () => minifigs.readManualMinifigs([uid], uid, { page: 2, page_size: 50 }));
  assert.equal(page.length, 50, 'with page_size the page applies');
  assert.equal(new Set(page.map((/** @type {{ fig_number: string }} */ f) => f.fig_number)).size, 50);
});
