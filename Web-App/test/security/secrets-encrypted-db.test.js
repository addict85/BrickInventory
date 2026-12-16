/**
 * Secrets lie encrypted in the database and come back out readable:
 * global keys, voucher PIN, TOTP secret. Plain text from the
 * time before is encrypted afterwards at startup. With a wrong key there is
 * null instead of a wrong value.
 *
 * Counter-checks (measured on 28.10.2026):
 *   A  the value written unencrypted in setGlobalSetting → red:
 *      “global keys …”
 *   B  encrypt() left out in POST /vouchers → red: “voucher PIN …”
 *   C  the start's re-encryption (encryptLegacySecrets(), reencrypt()) skips the vouchers → red:
 *      “legacy stock …” (since 01.11.2026 reencryptNumbers()
 *      also re-encrypts the PIN)
 * Counter-check (measured on 29.10.2026):
 *   D  secretMask() again appends the last four characters → red:
 *      “global keys …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const { environment, testData } = require('../helpers/sources');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ DATA_KEY: crypto.randomBytes(32).toString('base64') });

const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const g = _req('src/infra/secret.js');

const NAME = `geheim_${process.pid}`;

test('secrets encrypted', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1,'x') RETURNING id`, [NAME])).id;
  const prior = await db.get("SELECT value FROM global_settings WHERE key = 'brickset_api_key'");
  t.after(async () => {
    if (prior) await db.run("UPDATE global_settings SET value = $1 WHERE key = 'brickset_api_key'", [prior.value]);
    else await db.run("DELETE FROM global_settings WHERE key = 'brickset_api_key'");
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  const settings = _req('src/settings/settings.js');

  await t.test('global keys', async () => {
    await settings.setGlobalSetting('brickset_api_key', 'klar-brickset-4242');
    const raw = (await db.get("SELECT value FROM global_settings WHERE key = 'brickset_api_key'")).value;
    assert.ok(raw.startsWith('v2:') && !raw.includes('4242'), raw);
    assert.equal(await settings.getGlobalSetting('brickset_api_key'), 'klar-brickset-4242');
    const parsed = await settings.readSettings(uid, true);
    assert.equal(parsed.brickset_api_key, '\u2022'.repeat(12), 'the mask only says „gesetzt“');
  });

  await t.test('voucher PIN', async () => {
    const { base } = testServer(_req, { session: { userId: uid }, t });
    const r = await fetch(`${base}/api/v2/vouchers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number: '5045076374450012121', pin: '8642', amount: 50, currency: 'CHF' }),
    });
    const b = await r.json();
    assert.equal(r.status, 200, JSON.stringify(b));
    assert.equal(b.voucher.pin, '•••', 'only the mask to the outside');
    const raw = (await db.get('SELECT pin FROM vouchers WHERE id = $1', [b.voucher.id])).pin;
    assert.ok(raw.startsWith('v2:') && !raw.includes('8642'), raw);
    assert.equal(
      (await require('../helpers/sources').testArea('vouchers').vouchers.voucher(uid, b.voucher.id)).pin,
      '8642',
      'readable when decrypted',
    );
  });

  await t.test('TOTP secret', async () => {
    const zf = _req('src/factors/secondFactor.js');
    const secret = await zf.beginSetup(uid);
    const raw = (await db.get('SELECT secret FROM second_factor WHERE user_id = $1', [uid])).secret;
    assert.ok(raw.startsWith('v2:') && !raw.includes(secret), raw);
    assert.equal(g.decrypt(raw, zf.secondFactorContext(uid)), secret);
  });

  await t.test('legacy stock is encrypted afterwards', async () => {
    const gs = {
      ..._req('src/vouchers/repository/vouchers.js'),
      ...require('../helpers/sources').testArea('vouchers').vouchers,
    };
    const { id } = await gs.createVoucher(uid, {
      number: '5045076374450013131',
      pin: null,
      amount: 10,
      currency: 'CHF',
    });
    await db.run("UPDATE vouchers SET pin = '9753' WHERE id = $1", [id]);
    await gs.reencryptNumbers();
    const raw = (await db.get('SELECT pin FROM vouchers WHERE id = $1', [id])).pin;
    assert.ok(raw.startsWith('v2:'), raw);
    assert.equal(g.decrypt(raw, gs.pinContext(uid, id)), '9753');
  });

  await t.test('wrong key yields null, not nonsense', async () => {
    const value = g.encrypt('geheim', g.context('probe'));
    environment({ DATA_KEY: crypto.randomBytes(32).toString('base64') });
    g._forgetKey();
    const original = console.warn;
    console.warn = () => {};
    try {
      assert.equal(g.decrypt(value, g.context('probe')), null);
    } finally {
      console.warn = original;
    }
  });
});
