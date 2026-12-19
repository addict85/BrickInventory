/**
 * Moving and taking over wishlist items write several times; if a later
 * step fails, nothing stays half-written. A trigger on price_alerts
 * forces the error — the alert is the last step in each case.
 *
 * Counter-checks (measured 11.11.2026):
 *   A  moveWantedItem() without withWantedItemLock (body directly) → red:
 *      “move: the wishlist item stays with the old account”
 *   B  fulfillWantedItem() without withWantedItemLock → red: “take over: no set in
 *      stock, the wishlist item still stands”
 *   C  alarmTransfer() again with .catch(reportError) → red: “move:
 *      the error arrives”
 *   D  transferAlarm() without NOT EXISTS → red: “target with its own alert …”
 *      (primary key violation)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();

/** User ids by name. @type {Record<string, number>} */
const U = {};

async function seed() {
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  const client = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(client);
  } finally {
    client.release();
  }
  for (const name of ['sender', 'receiver']) {
    await db.run(`INSERT INTO users (username, password_hash) VALUES ($1,'x')`, [name]);
    U[name] = (await db.get('SELECT id FROM users WHERE username=$1', [name])).id;
  }
  await db.run(`INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts)
                VALUES ('75192-1', 'Millennium Falcon', 2017, 158, 7541)`);
  // The brake asks a function instead of a session variable: that applies
  // immediately to every connection of the pool.
  await db.exec(`CREATE FUNCTION bremse_an() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION alarm_bremse() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF bremse_an() THEN RAISE EXCEPTION 'erzwungen'; END IF;
      RETURN COALESCE(NEW, OLD);
    END $$;
    CREATE TRIGGER alarm_bremse BEFORE UPDATE OR DELETE ON price_alerts
      FOR EACH ROW EXECUTE FUNCTION alarm_bremse();`);
}

/** @param {boolean} an */
const toggle = an =>
  db.exec(`CREATE OR REPLACE FUNCTION bremse_an() RETURNS boolean LANGUAGE sql AS $$ SELECT ${an} $$`);
/** @param {() => Promise<void>} fn */
async function withBrake(fn) {
  await toggle(true);
  try {
    return await fn();
  } finally {
    await toggle(false);
  }
}

test('wishlist writes all or nothing', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;
  t.after(() => db.pool.end().catch(() => {}));
  await seed();
  const W = _req('src/wanted/wanted.js');
  /** @param {number} uid */
  const alarm = uid =>
    db.run(
      `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code)
                                  VALUES ($1, '75192-1', 'N', 'below', 500, 'EUR')`,
      [uid],
    );
  /** @param {number} uid */
  const wish = async uid =>
    (await db.all(`SELECT user_id FROM wanted WHERE set_number='75192-1' AND condition='N' AND user_id=$1`, [uid]))
      .length;
  /** @param {number} uid */
  const alertsOf = async uid =>
    (await db.all(`SELECT 1 FROM price_alerts WHERE set_number='75192-1' AND condition='N' AND user_id=$1`, [uid]))
      .length;

  await t.test('move: the error arrives', async () => {
    await W.addWantedItem(U.sender, '75192-1', 'N');
    await alarm(U.sender);
    await withBrake(() => assert.rejects(W.moveWantedItem(U.sender, '75192-1', 'N', U.receiver), /erzwungen/));
  });

  await t.test('move: the wishlist item stays with the old account', async () => {
    assert.equal(await wish(U.sender), 1, 'wanted item moved despite an error');
    assert.equal(await wish(U.receiver), 0);
    assert.equal(await alertsOf(U.sender), 1);
  });

  await t.test('move without error takes wishlist item and alert along', async () => {
    const r = await W.moveWantedItem(U.sender, '75192-1', 'N', U.receiver);
    assert.deepEqual(r, { moved: true, merged: false });
    assert.equal(await wish(U.receiver), 1);
    assert.equal(await alertsOf(U.receiver), 1);
    assert.equal(await alertsOf(U.sender), 0);
  });

  await t.test('target with its own alert: its alert applies, the wishlist item moves', async () => {
    await W.moveWantedItem(U.receiver, '75192-1', 'N', U.sender);
    await db.run(`DELETE FROM price_alerts`);
    await alarm(U.sender);
    await alarm(U.receiver);
    await db.run(`UPDATE price_alerts SET threshold = 123 WHERE user_id=$1`, [U.receiver]);
    const r = await W.moveWantedItem(U.sender, '75192-1', 'N', U.receiver);
    assert.equal(r.moved, true);
    const lines = await db.all(`SELECT user_id, threshold::float AS s FROM price_alerts`);
    assert.deepEqual(lines, [{ user_id: U.receiver, s: 123 }]);
  });

  await t.test('take over: no set in stock, the wishlist item still stands', async () => {
    await withBrake(() =>
      assert.rejects(W.fulfillWantedItem(U.receiver, U.receiver, '75192-1', 'N', { quantity: 1 }), /erzwungen/),
    );
    assert.equal(
      (await db.all(`SELECT 1 FROM sets WHERE user_id=$1`, [U.receiver])).length,
      0,
      'The set is recorded although removing failed',
    );
    assert.equal(await wish(U.receiver), 1);
  });

  await t.test('take over without error: set entered, wishlist item and alert gone', async () => {
    const r = await W.fulfillWantedItem(U.receiver, U.receiver, '75192-1', 'N', { quantity: 1 });
    assert.equal(r.action, 'added');
    assert.equal((await db.all(`SELECT 1 FROM sets WHERE user_id=$1`, [U.receiver])).length, 1);
    assert.equal(await wish(U.receiver), 0);
    assert.equal(await alertsOf(U.receiver), 0);
  });
});
