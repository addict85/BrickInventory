/**
 * Only an administrator clears the price cache; otherwise the installation's BrickLink quota could be
 * burned from outside.
 *
 * Counter-checks (measured 10.11.2026, each alone, reverted):
 *   A  in /admin/cache-clear the admin guard replaced by `(_q, _s, n) => n()` →
 *      red: “only … clears the price cache” (200 instead of 403)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { adminWithFactor } = require('../helpers/admin');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const db = testData();

const NAME = `haerte_${process.pid}`,
  PASS = 'Haerte-Passwort-1';
let uid = 0;

test('clearing the price cache', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const cleanUp = async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[NAME, `${NAME}_v`]]);
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', ['%203.0.113.%']);
  };
  await cleanUp();
  /** @param {string} n @param {boolean} admin */
  const create = async (n, admin) =>
    (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified, is_admin) VALUES ($1,$2,true,true,$3) RETURNING id`,
        [n, bcrypt.hashSync(PASS, 4), admin],
      )
    ).id;
  uid = await create(NAME, false);
  const adminUser = await create(`${NAME}_v`, true);
  await adminWithFactor(_req, adminUser);
  t.after(async () => {
    await cleanUp().catch(() => {});
  });

  await t.test('only an admin clears the price cache', async () => {
    // Otherwise the installation's BrickLink quota could be burned from outside.
    const SN = `haerte-${process.pid}-1`;
    await db.run(`INSERT INTO price_cache (set_number, condition, currency_code, avg_price) VALUES ($1,'N','EUR',1)`, [
      SN,
    ]);
    /** @param {number} id @param {number} admin */
    const clear = async (id, admin) => {
      const { base } = testServer(_req, { session: { userId: id, isAdmin: !!admin }, t });
      return (
        await fetch(`${base}/api/v2/admin/cache-clear`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).status;
    };
    const found = async () => !!(await db.get('SELECT 1 FROM price_cache WHERE set_number = $1', [SN]));
    assert.equal(await clear(uid, 0), 403);
    assert.equal(await found(), true, 'an ordinary account cleared the cache');
    assert.equal(await clear(adminUser, 1), 200);
    assert.equal(await found(), false);
  });
  await db.pool.end().catch(() => {});
});
