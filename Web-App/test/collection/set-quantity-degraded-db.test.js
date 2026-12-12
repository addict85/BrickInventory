/**
 * A quantity raise whose market price could not be read is still saved, and `degraded` names
 * `purchase-price`: the set detail (set-detail.js) then says that the price follows.
 *
 * Counter-check (measured 02.12.2026): the degradation in src/sets/service.ts named 'kaufpreis' again
 * (as before) → red: "degraded names the missing purchase price"
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, testServices, replaceServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();

replaceServices('finances', {
  setState: async () => {
    throw new Error('price service down');
  },
});

test('a raise without a market price is saved and says so', async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `degraded_${process.pid}`;
  const sn = `7${process.pid % 100000}-1`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (
    await db.get(`INSERT INTO users (username, password_hash, is_active) VALUES ($1, 'x', true) RETURNING id`, [name])
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1, $2)', [uid, sn]);
  await db.run(`INSERT INTO set_acquisitions (user_id, set_number, quantity, condition) VALUES ($1, $2, 1, 'N')`, [
    uid,
    sn,
  ]);

  const r = await testServices().sets.changeSet(uid, sn, { quantity_delta: 1 });
  assert.equal(r.quantity, 2, JSON.stringify(r));
  assert.ok(r.degraded?.includes('purchase-price'), `degraded names the missing purchase price: ${JSON.stringify(r)}`);
});
