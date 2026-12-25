/**
 * A first large import of loose parts or figures: they are new, so the planner's statistics know no manual row
 * yet. Their purchases may cost only little more than with fresh statistics; the time then grows with the rows, not
 * with their square. The same insert on the same machine is the measure, so no fixed number of seconds is needed.
 *
 * Counter-checks (measured 25.12.2026, each alone):
 *   A  0281 joins the bought parts with the manual rows as 0272 did → red: “new parts …”
 *   B  the same for figures → red: “new figures …”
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
const { catalogSet, holdsSet } = require('../helpers/inventory');

const ITEMS = 9000;
/** At most this many times the insert with fresh statistics (about 1 when measured, 0272's form about 15). */
const STALE_FACTOR = 3;

test('purchases of new items cost the same before the statistics know them', { timeout: 120_000 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const username = `acqbulk-${process.pid}`;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = $1', [username]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run('DELETE FROM users WHERE username = $1', [username]);
  const { id } = await db.get(
    `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
    [username],
  );
  const set = `acqbulk${process.pid}-1`;
  await catalogSet(db, set);
  await holdsSet(db, id, set, 1);

  for (const { name, table, purchases, key, value, background } of [
    {
      name: 'new parts are bought at the cost of known ones',
      table: 'parts',
      purchases: 'part_acquisitions',
      key: 'part_number, color_id',
      value: `'abm' || g, g % 40`,
      background: `'abs' || g, g % 40`,
    },
    {
      name: 'new figures are bought at the cost of known ones',
      table: 'minifigs',
      purchases: 'minifig_acquisitions',
      key: 'fig_number',
      value: `'abm' || g`,
      background: `'abs' || g`,
    },
  ])
    await t.test(name, async () => {
      // Out of sets only: that is what the statistics know when the import begins.
      await db.run(
        `INSERT INTO ${table} (user_id, set_number, ${key}, source)
         SELECT $1, $2, ${background}, 'set' FROM generate_series(1, 20000) g`,
        [id, set],
      );
      await db.exec(`ANALYZE ${table}`);

      const { stale, fresh, moved } = await db.transaction(async (/** @type {any} */ tx) => {
        await tx.run('SET LOCAL statement_timeout = 0');
        await tx.run(
          `INSERT INTO ${table} (user_id, ${key}, source)
           SELECT $1, ${value}, 'manual' FROM generate_series(1, ${ITEMS}) g`,
          [id],
        );
        const before = await tx.get(`SELECT max(version) AS v FROM ${table} WHERE user_id = $1`, [id]);
        // One purchase per item and day: the second round buys on another day.
        const buy = async (/** @type {string} */ day) => {
          const start = performance.now();
          await tx.run(
            `INSERT INTO ${purchases} (user_id, ${key}, quantity, unit_price, condition, created_at)
             SELECT user_id, ${key}, 1, 0.1, 'N', $2::timestamptz FROM ${table}
              WHERE user_id = $1 AND source = 'manual'`,
            [id, day],
          );
          return performance.now() - start;
        };
        const first = await buy('2026-01-02T10:00:00Z');
        const after = await tx.get(
          `SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1 AND source = 'manual' AND version > $2`,
          [id, before.v],
        );
        await tx.run(`ANALYZE ${table}`);
        return { stale: first, fresh: await buy('2026-01-03T10:00:00Z'), moved: after.n };
      });
      t.diagnostic(`${ITEMS} ${table}: ${stale.toFixed(0)} ms unknown to the statistics, ${fresh.toFixed(0)} ms known`);
      assert.equal(moved, ITEMS, 'every bought item has a new version');
      assert.ok(stale <= STALE_FACTOR * fresh, `${stale.toFixed(0)} ms against ${fresh.toFixed(0)} ms`);
    });
});
