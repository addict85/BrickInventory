/**
 * The upload, voucher-PDF and stream slots of an account count across web processes: another process is another
 * database session holding the same advisory locks (src/http/accountLimit.ts). Here a plain connection plays the
 * other process.
 *
 * Counter-checks (20.12.2026, not yet run; each alone):
 *   A  receiptsAccountSpace() without the pg_try_advisory_lock call (local set only) → red: “slots another process
 *      holds count here too” (a release instead of null)
 *   B  the release without pg_advisory_unlock → red: “a released slot is free for the other process” (the other
 *      session does not get the lock)
 *   C  lockKey() without the account (second value 0) → red: “another account is not affected” (null)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));
const { receiptsAccountSpace, shareAccountSlots, closeAccountSlots, CONCURRENT } = _req('src/http/accountLimit.js');
const { LOCKS } = _req('src/infra/lockNamespaces.js');

const ACCOUNT = 900_000_000 + (process.pid % 1_000_000);
const GATE_INDEX = Object.keys(CONCURRENT).indexOf('upload');
const key = (/** @type {number} */ slot) => LOCKS.ACCOUNT_SLOT + GATE_INDEX * 100 + slot;

test('account slots across processes', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  shareAccountSlots(() => S.testAccess().ownConnection());
  const other = new Client({ connectionString: process.env.DATABASE_URL });
  await other.connect();
  t.after(async () => {
    await closeAccountSlots();
    await other.end().catch(() => {});
    await S.testData()
      .pool.end()
      .catch(() => {});
  });

  await t.test('slots another process holds count here too', async () => {
    for (let slot = 0; slot < CONCURRENT.upload; slot++)
      await other.query('SELECT pg_advisory_lock($1, $2)', [key(slot), ACCOUNT]);
    assert.equal(await receiptsAccountSpace('upload', ACCOUNT), null);
  });

  await t.test('another account is not affected', async () => {
    const free = await receiptsAccountSpace('upload', ACCOUNT + 1);
    assert.ok(free);
    free();
  });

  await t.test('a slot the other process gives up is free here', async () => {
    await other.query('SELECT pg_advisory_unlock($1, $2)', [key(0), ACCOUNT]);
    const free = await receiptsAccountSpace('upload', ACCOUNT);
    assert.ok(free);
    assert.equal(await receiptsAccountSpace('upload', ACCOUNT), null, 'the second slot is still the other one’s');
    free();
  });

  await t.test('a released slot is free for the other process', async () => {
    // The release unlocks asynchronously; the other session tries until it gets the lock.
    let ok = false;
    for (let i = 0; i < 50 && !ok; i++) {
      ok = (await other.query('SELECT pg_try_advisory_lock($1, $2) AS ok', [key(0), ACCOUNT])).rows[0].ok;
      if (!ok) await new Promise(r => setTimeout(r, 20));
    }
    assert.equal(ok, true);
  });
});
