/**
 * Row and purchase of a part or figure recorded by hand are one booking: a failure leaves neither, and a delete
 * beside it cannot leave a purchase without its item, which no list shows and the finances still count.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  bookPart() without a transaction around row and purchase → red: “a failed purchase leaves no part”
 *   B  the same for bookMinifig() → red: “a failed purchase leaves no figure”
 *   C  bookPart() reads the row without locking it and takes no inventory lock → red: “a part deleted while a
 *      purchase is booked …”
 *   D  the same for bookMinifig() → red: “a figure deleted while a purchase is booked …”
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
const inv = require('../helpers/inventory');
const db = S.testData();

const PROBE = 93_001;
const PAUSE = `PERFORM pg_advisory_xact_lock(${PROBE}); PERFORM pg_sleep(0.4);`;

const KINDS = [
  {
    name: 'part',
    table: 'parts',
    purchases: 'part_acquisitions',
    column: 'part_number',
    at: (/** @type {string} */ n) => `/parts/${n}/5`,
    body: (/** @type {string} */ n) => ({ part_number: n, color_id: 5, part_name: 'x' }),
    holds: (/** @type {number} */ uid, /** @type {string} */ n) =>
      inv.holdsPart(db, uid, n, { colorId: 5, quantity: 2, price: 1 }),
  },
  {
    name: 'figure',
    table: 'minifigs',
    purchases: 'minifig_acquisitions',
    column: 'fig_number',
    at: (/** @type {string} */ n) => `/minifigs/${n}`,
    body: (/** @type {string} */ n) => ({ fig_number: n, fig_name: 'x' }),
    holds: (/** @type {number} */ uid, /** @type {string} */ n) =>
      inv.holdsMinifig(db, uid, n, { quantity: 2, price: 1 }),
  },
];

test('booking and deleting by hand', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `booking_delete_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [NAME])).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const { base } = testServer(_req, { session: { userId: uid }, t });
  /** @param {string} method @param {string} at @param {object} [body] @param {Record<string, string>} [headers] */
  const call = async (method, at, body, headers = {}) => {
    const r = await fetch(`${base}/api/v2${at}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: /** @type {any} */ (await r.json()) };
  };
  /** Runs `during` with a trigger on `table` that runs `body` for this account's rows.
   * @template T @param {string} table @param {string} body @param {() => Promise<T>} during */
  const withTrigger = async (table, body, during) => {
    await db.pool.query(`CREATE OR REPLACE FUNCTION booking_delete_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.user_id = ${uid} THEN ${body} END IF; RETURN NEW; END $$`);
    await db.pool.query(
      `CREATE TRIGGER booking_delete_probe BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION booking_delete_probe()`,
    );
    try {
      return await during();
    } finally {
      await db.pool.query(`DROP TRIGGER booking_delete_probe ON ${table}`);
      await db.pool.query('DROP FUNCTION booking_delete_probe()');
    }
  };
  /** Resolves once the other request sits in the trigger; pg_stat_activity hides what the server's role does. */
  const sleeping = async () => {
    for (let i = 0; i < 200; i++) {
      const row = await db.get(
        `SELECT 1 AS there FROM pg_locks WHERE locktype = 'advisory' AND objid = ${PROBE} AND granted
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      );
      if (row) return;
      await new Promise(done => setTimeout(done, 10));
    }
    assert.fail('the other request never reached the trigger');
  };
  /** @param {string} table @param {string} column @param {string} n */
  const count = async (table, column, n) =>
    (await db.get(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1 AND ${column} = $2`, [uid, n])).n;

  for (const [i, kind] of KINDS.entries()) {
    await t.test(`a failed purchase leaves no ${kind.name}, and the same key books once`, async () => {
      const n = kind.name === 'part' ? '9333' : 'fig-9333';
      const body = { ...kind.body(n), quantity: 4, unit_price: 2, condition: 'N' };
      const key = { 'Idempotency-Key': `booking-delete-${process.pid}-${i}` };
      const at = `/${kind.table}`;
      const failed = await withTrigger(kind.purchases, `RAISE EXCEPTION 'probe';`, () => call('POST', at, body, key));
      assert.equal(failed.status, 500);
      assert.equal(await count(kind.table, kind.column, n), 0, 'a row without a purchase');
      const again = await call('POST', at, body, key);
      assert.deepEqual([again.status, again.body.action], [200, 'added']);
      const sum = `SELECT sum(quantity)::int AS n FROM ${kind.purchases} WHERE user_id = $1 AND ${kind.column} = $2`;
      assert.equal((await db.get(sum, [uid, n])).n, 4);
    });

    await t.test(`a ${kind.name} deleted while a purchase is booked goes with it`, async () => {
      const n = kind.name === 'part' ? '9334' : 'fig-9334';
      await kind.holds(uid, n);
      const body = { ...kind.body(n), quantity: 3, unit_price: 9, condition: 'U' };
      const [booked, deleted] = await withTrigger(kind.purchases, PAUSE, async () => {
        const booking = call('POST', `/${kind.table}`, body);
        await sleeping();
        return Promise.all([booking, call('DELETE', kind.at(n))]);
      });
      assert.deepEqual([booked.status, deleted.status], [200, 200]);
      assert.equal(await count(kind.table, kind.column, n), 0);
      assert.equal(await count(kind.purchases, kind.column, n), 0, 'a purchase without its item');
    });

    await t.test(`a ${kind.name} deleted while the purchase waits is recorded anew`, async () => {
      const n = kind.name === 'part' ? '9335' : 'fig-9335';
      await kind.holds(uid, n);
      const body = { ...kind.body(n), quantity: 3, unit_price: 9, condition: 'U' };
      const [deleted, booked] = await withTrigger('trash', PAUSE, async () => {
        const deletion = call('DELETE', kind.at(n));
        await sleeping();
        return Promise.all([deletion, call('POST', `/${kind.table}`, body)]);
      });
      assert.deepEqual([deleted.status, booked.status], [200, 200]);
      assert.equal(await count(kind.purchases, kind.column, n), 1);
      assert.equal(await count(kind.table, kind.column, n), 1, 'a purchase without its item');
    });
  }
});
