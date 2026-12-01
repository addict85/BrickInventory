/**
 * A new installation values in Swiss francs; the administrator's default (global key
 * default_currency) applies to accounts without a choice of their own, in the database
 * (account_currency(), purchase trigger) and in what the clients read. Migration 0144 keeps
 * the currency of accounts that existed before.
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   A  account_currency() falls back to 'EUR' again (migration 0144) → red: “a new account
 *      values in CHF”
 *   B  readSettings() without the effective currency → red: “the clients read the effective
 *      currency” (raw settings lack `currency`)
 *   C  settingWithAccess() reads the global 'currency' key again → red: “the administrator's
 *      default applies to accounts without a choice”
 *   D  the INSERT that pins existing accounts removed from 0144 → red: “existing accounts keep
 *      their currency”
 *   E  the condition "holds an amount" removed from that INSERT → red: “an account without
 *      amounts follows the default” (the fresh administrator was pinned to EUR)
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('./helpers/db');
const { testServer } = require('./helpers/server');
const db = testData();
const P = process.pid;

test('default currency CHF and the administrator default', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = ['plain', 'own', 'admin', 'old', 'fresh'].map(n => `cur_${n}_${P}`);
  const account = async (name, admin = false) => {
    await db.run('DELETE FROM users WHERE username = $1', [name]);
    return (
      await db.get(
        `INSERT INTO users (username, password_hash, is_admin, is_active) VALUES ($1,'x',$2,true) RETURNING id`,
        [name, admin],
      )
    ).id;
  };
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [names]).catch(() => {});
    await db.run(`DELETE FROM global_settings WHERE key IN ('default_currency', 'currency')`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`DELETE FROM global_settings WHERE key IN ('default_currency', 'currency')`);
  const sqlCurrency = async uid => (await db.get('SELECT account_currency($1) AS c', [uid])).c;
  const raw = async (uid, admin = false) => {
    const { base } = testServer(_req, { session: { userId: uid, username: 'x', isAdmin: admin }, t });
    const r = await fetch(`${base}/api/v2/settings/raw`);
    return (await r.json()).settings;
  };

  const plain = await account(names[0]);
  const own = await account(names[1]);
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'USD')`, [own]);

  await t.test('a new account values in CHF', async () => {
    assert.equal(await sqlCurrency(plain), 'CHF', 'a new account values in CHF');
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10294-1')`, [plain]);
    await db.run(
      `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition) VALUES ($1,'10294-1',1,10,'N')`,
      [plain],
    );
    const c = await db.get(`SELECT currency FROM set_acquisitions WHERE user_id = $1`, [plain]);
    assert.equal(c.currency, 'CHF', 'a purchase without currency is in CHF');
  });

  await t.test('the clients read the effective currency', async () => {
    assert.equal((await raw(plain)).currency, 'CHF', 'the clients read the effective currency');
    assert.equal((await raw(own)).currency, 'USD', 'an own choice wins');
  });

  await t.test("the administrator's default applies to accounts without a choice", async () => {
    const admin = await account(names[2], true);
    // An administrator without a second factor may only set one up (secondFactorRequired).
    const zf = _req('src/factors/secondFactor.js');
    const { decrypt } = _req('src/infra/secret.js');
    await zf.beginSetup(admin);
    const s = await db.get('SELECT secret FROM second_factor WHERE user_id = $1', [admin]);
    const code = zf.hotp(zf.fromBase32(decrypt(s.secret, zf.secondFactorContext(admin))), zf.timeStep());
    assert.ok(await zf.confirmSetup(admin, code), 'Precondition: factor active');
    const { base } = testServer(_req, { session: { userId: admin, username: names[2], isAdmin: true }, t });
    const post = body =>
      fetch(`${base}/api/v2/settings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: base },
        body: JSON.stringify(body),
      });
    assert.equal((await post({ default_currency: 'XYZ' })).status, 400, 'an unknown currency is refused');
    const r = await post({ default_currency: 'EUR' });
    assert.equal(r.status, 200, await r.text());
    assert.equal(await sqlCurrency(plain), 'EUR');
    assert.equal(
      (await raw(plain)).currency,
      'EUR',
      "the administrator's default applies to accounts without a choice",
    );
    const svc = _req('src/settings/settings.js');
    const { testServices } = require('./helpers/sources');
    const k = testServices().settings;
    assert.equal(await k.userValue(plain, 'currency', 'CHF'), 'EUR', 'the server code reads the same default');
    assert.equal((await raw(own)).currency, 'USD', 'an own choice still wins');
    assert.ok(svc.CURRENCIES.has('DKK'));
  });

  await t.test('existing accounts keep their currency', async () => {
    await db.run(`DELETE FROM global_settings WHERE key = 'default_currency'`);
    await db.run(`INSERT INTO global_settings (key, value) VALUES ('currency', 'GBP')`);
    const old = await account(names[3]);
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10294-1')`, [old]);
    await db.run(
      `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, currency) VALUES ($1,'10294-1',1,10,'N','GBP')`,
      [old],
    );
    // The first administrator of a fresh installation exists before the migrations run; it holds no amount.
    const fresh = await account(names[4]);
    const sql = fs.readFileSync(
      path.join(__dirname, '..', 'db', 'migrations', '0144-default-currency-chf.sql'),
      'utf8',
    );
    await db.run(sql);
    const pinned = await db.get(`SELECT value FROM user_settings WHERE user_id = $1 AND key = 'currency'`, [old]);
    assert.equal(pinned?.value, 'GBP', 'existing accounts keep their currency');
    const unpinned = await db.get(`SELECT value FROM user_settings WHERE user_id = $1 AND key = 'currency'`, [fresh]);
    assert.equal(unpinned, undefined, 'an account without amounts follows the default');
    assert.equal(await sqlCurrency(fresh), 'GBP', '… which is now the administrator default');
    assert.equal(
      (await db.get(`SELECT value FROM user_settings WHERE user_id = $1 AND key = 'currency'`, [own])).value,
      'USD',
    );
    const g = await db.all(`SELECT key, value FROM global_settings WHERE key IN ('currency', 'default_currency')`);
    assert.deepEqual(g, [{ key: 'default_currency', value: 'GBP' }], 'the legacy key became the default');
  });
});
