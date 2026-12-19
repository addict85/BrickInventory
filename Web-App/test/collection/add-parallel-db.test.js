/**
 * Adding: concurrently, and with nonsensical input.
 *
 * Hence here: real parallel calls against real Postgres connections.
 * Without a lock the checks fail immediately — proven by counter-check.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testContext } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();
const { holdsSet } = require('../helpers/inventory');

test('capturing under load', { concurrency: 1 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    await db.pool.end().catch(() => {});
    noDb(t, e);
    return;
  }

  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  const c = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c);
  } finally {
    c.release();
  }

  // Loaded unbound: in the transaction the service gets its context `t`.
  const { addPurchaseAtTag } = require(path.join(__dirname, '..', '..', 'dist', 'src', 'inventory', 'acquisitions.js'));
  const holding = testContext('inventory');

  await db.run("INSERT INTO users (username,password_hash) VALUES ('last','x')");
  const uid = (await db.get("SELECT id FROM users WHERE username='last'")).id;

  /** @param {string} sn */
  const state = async sn =>
    db.get(
      `SELECT COUNT(*)::int AS lines, COALESCE(SUM(quantity),0)::int AS quantity
       FROM set_acquisitions WHERE user_id=$1 AND set_number=$2`,
      [uid, sn],
    );

  await t.test('ten concurrent acquisitions yield ONE daily row with quantity 10', async () => {
    await holdsSet(db, uid, '70001-1', 0);
    await Promise.all(
      Array.from({ length: 10 }, () =>
        holding.transact(
          (/** @type {import('node:test').TestContext} */ tt) =>
            addPurchaseAtTag(tt, 'set', uid, ['70001-1'], { quantity: 1, price: 10, condition: 'N' }),
          { locks: [{ account: uid, key: '70001-1' }] },
        ),
      ),
    );

    const s = await state('70001-1');
    assert.equal(s.quantity, 10, `Quantity ${s.quantity} instead of 10 — acquisitions got lost`);
    assert.equal(s.lines, 1, `${s.lines} day rows instead of one — the rule „one purchase price per day“ is violated`);
  });

  await t.test('the index does not even allow a second daily row', async () => {
    await holdsSet(db, uid, '70002-1', 0);
    // The net under the lock: a path that forgets the lock fails
    // at the database instead of silently creating a second row.
    await db.run(
      `INSERT INTO set_acquisitions (user_id,set_number,quantity,purchase_price,condition)
                  VALUES ($1,'70002-1',1,5,'N')`,
      [uid],
    );
    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO set_acquisitions (user_id,set_number,quantity,purchase_price,condition)
                    VALUES ($1,'70002-1',1,5,'N')`,
          [uid],
        ),
      /duplicate key|unique/i,
      'A second acquisition on the same day was possible — the index is missing',
    );
  });

  await t.test('the same for manual parts and minifigures', async () => {
    await db.run(
      `INSERT INTO part_acquisitions (user_id,part_number,color_id,quantity,unit_price,condition)
                  VALUES ($1,'3001',4,1,0.5,'N')`,
      [uid],
    );
    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO part_acquisitions (user_id,part_number,color_id,quantity,unit_price,condition)
       VALUES ($1,'3001',4,1,0.5,'N')`,
          [uid],
        ),
      /duplicate key|unique/i,
    );

    await db.run(
      `INSERT INTO minifig_acquisitions (user_id,fig_number,quantity,unit_price,condition)
                  VALUES ($1,'sw0001',1,3,'N')`,
      [uid],
    );
    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO minifig_acquisitions (user_id,fig_number,quantity,unit_price,condition)
       VALUES ($1,'sw0001',1,3,'N')`,
          [uid],
        ),
      /duplicate key|unique/i,
    );
  });

  await t.test('a different DAY stays a row of its own', async () => {
    await db.run(
      `INSERT INTO set_acquisitions (user_id,set_number,quantity,purchase_price,condition,created_at)
                  VALUES ($1,'70002-1',1,5,'N', NOW() - INTERVAL '2 days')`,
      [uid],
    );
    const s = await state('70002-1');
    assert.equal(s.lines, 2, 'The index may only prevent the SAME day');
  });

  await db.pool.end().catch(() => {});
});

test('quantities and prices are checked', () => {
  const V = _req('src/contract/input.js');

  // Quantity: 1 to 10 000, everything else is caught.
  assert.equal(V.acquisitionQuantity(-5), 1, 'negative quantity got through');
  assert.equal(V.acquisitionQuantity(0), 1);
  assert.equal(V.acquisitionQuantity(999999999), 10000, 'implausible quantity got through');
  assert.equal(V.acquisitionQuantity('3'), 3);
  assert.equal(V.acquisitionQuantity(undefined), 1);

  // Price: empty means “no price", negative is rejected (src/contract/money.ts).
  const { moneyInput } = _req('src/contract/money.js');
  assert.equal(moneyInput('', 'Preis'), null);
  assert.equal(moneyInput(null, 'Preis'), null);
  assert.equal(moneyInput('49,90', 'Preis'), 49.9, 'comma as decimal separator');
  assert.equal(moneyInput(0, 'Preis'), 0, '0 is a valid price, not a missing one');
  assert.throws(
    () => moneyInput(-20, 'Preis'),
    /negativ/,
    'a negative purchase price silently lowers the total value of the collection',
  );
  assert.throws(() => moneyInput(5_000_000, 'Preis'), /unplausibel/);
  assert.throws(() => moneyInput('abc', 'Preis'), /Ungültiger Betrag/, 'Text is not a price, not even a missing one');
});

test('a broken CSV entry does not topple the whole file', async () => {
  const { csvReadIn, skippedHint } = _req('src/contract/csvFormat.js');

  // Exactly the file that aborted the whole import on the running server:
  // line 3 has one column instead of three.
  const broken = 'set_number,quantity,purchase_price\n10280,1,20\nMÜLL;;;\n75192,2,30\n';
  const r = await csvReadIn(broken);
  assert.equal(r.records.length, 3, 'usable rows got lost — previously the whole import aborted');
  assert.equal(r.records[0].set_number, '10280');
  assert.equal(r.records[2].set_number, '75192', 'the row AFTER the error is missing');

  // Semicolon files are still recognized.
  const semi = await csvReadIn('set_number;quantity\n10280;2\n');
  assert.equal(semi.delimiter, ';');
  assert.equal(semi.records[0].quantity, '2');

  // Really empty lines count as skipped and are named.
  const empty = await csvReadIn('set_number,quantity\n10280,1\n,\n');
  assert.equal(empty.records.length, 1);
  assert.deepEqual(empty.skipped, [3], 'Row number as in the editor, 1-based including the header row');
  assert.match(skippedHint(empty.skipped), /1 Zeile\(n\) übersprungen \(Zeile 3\)/);
  assert.equal(skippedHint([]), null, 'no hint without skipped rows');
});
