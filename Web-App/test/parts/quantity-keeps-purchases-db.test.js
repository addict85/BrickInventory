/**
 * A new quantity of a part or figure leaves the purchases' price and condition alone, also when the request carries
 * them: the apps send along the averaged price they show, which would replace the one of a purchase the user never
 * touched. An edit of price or condition alone still lands in the newest purchase.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  withoutCarriedFields() returns the edit as it came → red: “a step down keeps what was paid”, “a step up …”
 *   B  changesQuantity() knows no quantity_delta → red: “a step down at one piece”
 *   C  changesQuantity() always true → red: “price and condition alone are written”
 *   D  in overwrites() the carried fields count with a new quantity too → red: “a step on an older version”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = S.testData();

const KINDS = [
  { name: 'part', table: 'parts', purchases: 'part_acquisitions', column: 'part_number', address: 'parts' },
  { name: 'figure', table: 'minifigs', purchases: 'minifig_acquisitions', column: 'fig_number', address: 'minifigs' },
];

test('a new quantity and what was paid', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const uid = (
    await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [
      `quantity_keeps_${process.pid}`,
    ])
  ).id;
  t.after(() => db.pool.end().catch(() => {}));
  const { base } = testServer(_req, { session: { userId: uid }, t });
  let made = 9500;

  for (const kind of KINDS) {
    const part = kind.name === 'part';
    /** An item of its own per case: three at 1.50 new, then one at 9.00 used. */
    const item = async (
      rows = [
        [3, 1.5, 'N', '2026-01-10'],
        [1, 9, 'U', '2026-02-10'],
      ],
    ) => {
      const n = `${part ? '' : 'fig-'}${++made}`;
      const more = part ? ', color_id' : '';
      const color = part ? ', 5' : '';
      await db.run(
        `INSERT INTO ${kind.table} (user_id, source, ${kind.column}${more}) VALUES ($1, 'manual', $2${color})`,
        [uid, n],
      );
      for (const row of rows)
        await db.run(
          `INSERT INTO ${kind.purchases} (user_id, ${kind.column}, quantity, unit_price, condition, created_at${more})
           VALUES ($1, $2, $3, $4, $5, $6${color})`,
          [uid, n, ...row],
        );
      return n;
    };
    /** @param {string} n @param {object} body @param {string} [version] */
    const put = async (n, body, version) => {
      const r = await fetch(`${base}/api/v2/${kind.address}/${n}${part ? '/5' : ''}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(version ? { 'If-Match': `"${version}"` } : {}) },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: /** @type {any} */ (await r.json()) };
    };
    /** @param {string} n */
    const version = async n =>
      (
        await db.get(`SELECT version::text AS v FROM ${kind.table} WHERE user_id = $1 AND ${kind.column} = $2`, [
          uid,
          n,
        ])
      ).v;
    /** quantity × price condition, oldest first @param {string} n */
    const paid = async n =>
      (
        await db.all(
          `SELECT quantity, unit_price::float8 AS price, condition FROM ${kind.purchases}
            WHERE user_id = $1 AND ${kind.column} = $2 ORDER BY created_at, id`,
          [uid, n],
        )
      ).map((/** @type {any} */ r) => `${r.quantity}x${r.price} ${r.condition}`);

    await t.test(`${kind.name}: a step down keeps what was paid`, async () => {
      for (const body of [
        { quantity: 3, quantity_delta: -1, unit_price: 3.375, condition: 'U' },
        { quantity: 3, unit_price: 3.375, condition: 'U' },
        { quantity: 3, quantity_delta: -1, unit_price: null, condition: null },
      ]) {
        const n = await item();
        const r = await put(n, body);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(await paid(n), ['3x1.5 N'], JSON.stringify(body));
        assert.deepEqual(r.body.ignored, body.unit_price === null ? undefined : ['unit_price', 'condition']);
      }
    });

    await t.test(`${kind.name}: a step down at one piece changes nothing`, async () => {
      const n = await item([[1, 9, 'U', '2026-02-10']]);
      const r = await put(n, { quantity: 1, quantity_delta: -1, unit_price: 2, condition: 'N' });
      assert.equal(r.body.quantity, 1);
      assert.deepEqual(await paid(n), ['1x9 U']);
    });

    await t.test(`${kind.name}: a step up leaves the purchases before it`, async () => {
      const n = await item();
      const r = await put(n, { quantity: 5, quantity_delta: 1, unit_price: 3.375, condition: 'N' });
      assert.equal(r.body.quantity, 5);
      const after = await paid(n);
      assert.deepEqual(after.slice(0, 2), ['3x1.5 N', '1x9 U']);
      assert.doesNotMatch(after[2] ?? '', /3\.375/, 'the shown average as the price of the new one');
    });

    await t.test(`${kind.name}: price and condition alone are written to the newest purchase`, async () => {
      for (const extra of [{}, { quantity: 4 }, { quantity: 4, quantity_delta: 0 }]) {
        const n = await item();
        const r = await put(n, { ...extra, unit_price: 7, condition: 'N' });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.deepEqual(await paid(n), ['3x1.5 N', '1x7 N'], JSON.stringify(extra));
        assert.equal(r.body.ignored, undefined);
      }
    });

    await t.test(`${kind.name}: a step on an older version is no conflict over a price it does not write`, async () => {
      const n = await item();
      const seen = await version(n);
      await db.run(
        `UPDATE ${kind.purchases} SET unit_price = 8 WHERE user_id = $1 AND ${kind.column} = $2 AND condition = 'U'`,
        [uid, n],
      );
      assert.notEqual(await version(n), seen);
      const r = await put(n, { quantity: 3, quantity_delta: -1, unit_price: 3.375, condition: 'U' }, seen);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(await paid(n), ['3x1.5 N']);
    });
  }
});
