/**
 * The upload, voucher-PDF and stream slots of an account count across web processes: another process is another
 * database session holding the same advisory locks (src/http/accountLimit.ts). Here a plain connection plays the
 * other process.
 *
 * Counter-checks (20.12.2026, not yet run; each alone):
 *   A  claimAccountSlot() without the pg_try_advisory_lock call (local set only) → red: “slots another process
 *      holds count here too” (a release instead of null)
 *   B  the release without pg_advisory_unlock → red: “a released slot is free for the other process” (the other
 *      session does not get the lock)
 *   C  lockKey() without the account (second value 0) → red: “another account is not affected” (null)
 *   D  (02.01.2027) ownConnection() ignoring its limit → red: “a database that no longer answers …” (no answer)
 *   E  (02.01.2027) dropConnection() not called after a failed query → red: the same test (its lock stays)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { portOf } = require('../helpers/server');
const { until } = require('../helpers/time');
const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));
const { claimAccountSlot, shareAccountSlots, closeAccountSlots, CONCURRENT } = _req('src/http/accountLimit.js');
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

  /** The release unlocks asynchronously; the other session tries until it gets the lock. @param {number} account */
  const freeForOthers = account =>
    until(async () => (await other.query('SELECT pg_try_advisory_lock($1, $2) AS ok', [key(0), account])).rows[0].ok);

  await t.test('slots another process holds count here too', async () => {
    for (let slot = 0; slot < CONCURRENT.upload; slot++)
      await other.query('SELECT pg_advisory_lock($1, $2)', [key(slot), ACCOUNT]);
    assert.equal(await claimAccountSlot('upload', ACCOUNT), null);
  });

  await t.test('another account is not affected', async () => {
    const free = await claimAccountSlot('upload', ACCOUNT + 1);
    assert.ok(free);
    free();
  });

  await t.test('a slot the other process gives up is free here', async () => {
    await other.query('SELECT pg_advisory_unlock($1, $2)', [key(0), ACCOUNT]);
    const free = await claimAccountSlot('upload', ACCOUNT);
    assert.ok(free);
    assert.equal(await claimAccountSlot('upload', ACCOUNT), null, 'the second slot is still the other one’s');
    free();
  });

  await t.test('a released slot is free for the other process', async () => {
    assert.ok(await freeForOthers(ACCOUNT));
  });

  await t.test('a database that no longer answers costs seconds and a 503, then the slots work again', async () => {
    await closeAccountSlots();
    // Between the server and the database; while `silent`, nothing comes back, as after a lost route.
    let silent = false;
    const target = new URL(process.env.DATABASE_URL ?? '');
    const port = Number(target.port || 5432);
    /** @type {Set<import('node:net').Socket>} */
    const open = new Set();
    const line = net.createServer(c => {
      open.add(c);
      const up = net.connect(port, target.hostname);
      c.pipe(up);
      up.on('data', d => silent || c.write(d));
      for (const [a, b] of [
        [c, up],
        [up, c],
      ])
        a.on('error', () => b.destroy()).on('close', () => b.destroy());
    });
    await new Promise(r => line.listen(0, '127.0.0.1', () => r(null)));
    t.after(() => {
      for (const c of open) c.destroy();
      line.close();
    });
    target.port = String(portOf(line));
    const through = _req('db/database.js').createDb({ connection: { connectionString: String(target) }, pool: {} });
    shareAccountSlots(() => through.ownConnection(1_000));
    (await claimAccountSlot('upload', ACCOUNT + 2))?.();
    // Its unlock is through before the line falls silent.
    assert.ok(await freeForOthers(ACCOUNT + 2));
    await other.query('SELECT pg_advisory_unlock($1, $2)', [key(0), ACCOUNT + 2]);
    silent = true;
    // Without its own limit the claim would never come back: the test ends the line after a while instead of hanging.
    let cut = false;
    const cutLine = () => {
      cut = true;
      for (const c of open) c.destroy();
    };
    const giveUp = setTimeout(cutLine, 15_000);
    await assert.rejects(claimAccountSlot('upload', ACCOUNT + 2), { kind: 'unavailable', code: 'server_busy' });
    clearTimeout(giveUp);
    assert.equal(cut, false, 'the limit ends the wait, not the connection');
    silent = false;
    const free = await claimAccountSlot('upload', ACCOUNT + 2);
    assert.ok(free, 'a new connection');
    free();
    // The lost answer may have been a lock: the old connection must not go on holding it.
    assert.ok(await freeForOthers(ACCOUNT + 2), 'no slot left behind');
  });
});
