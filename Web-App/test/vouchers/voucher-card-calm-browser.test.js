/**
 * A voucher card stays calm: its actions sit in a menu instead of a row of buttons, in the real browser, in the household on the phone.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  .voucher-actions > .more-menu again flex → red: “voucher card calm”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsPart } = require('../helpers/inventory');

test('voucher card', { timeout: 300_000 }, async t => {
  const NAME = `r14_${process.pid}`,
    WAITING = `${NAME}_wartet`;
  const app = await startApp(t, {
    name: NAME,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      // The button for all balances stands there only while the installation asks LEGO.
      await db.run(
        `INSERT INTO global_settings (key, value) VALUES ('gift_card_balance_lookup', '1')
         ON CONFLICT (key) DO UPDATE SET value = '1'`,
      );
      await db.run(
        `INSERT INTO part_catalog (part_number, part_name, category_name) VALUES ('99901', 'Rätselteil', '999') ON CONFLICT DO NOTHING`,
      );
      await holdsPart(db, uid, '99901', { setNumber: '10294-1', colorId: 0, quantity: 3 });
      await db.run(
        `INSERT INTO part_catalog (part_number, part_name, category_name) VALUES ('99902', 'Kennstein', 'Bricks') ON CONFLICT DO NOTHING`,
      );
      await holdsPart(db, uid, '99902', { setNumber: '10294-1', colorId: 0, quantity: 2 });
      await db.run(
        `INSERT INTO users (username, new_email, password_hash, is_active, email_verified, registration_pending)
      VALUES ($1, $2, 'x', true, false, true)`,
        [WAITING, `${WAITING}@example.org`],
      );
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, settle } = app;
  // The startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  const smtpBefore = await db.all(
    "SELECT key, value FROM global_settings WHERE key IN ('smtp_host', 'smtp_user', 'registration_enabled')",
  );
  await db.run("DELETE FROM global_settings WHERE key IN ('smtp_host', 'smtp_user', 'registration_enabled')");
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(400);
  };
  /** @param {number} width @param {number} height */
  const phone = (width, height) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: 1, mobile: true });
  /** @param {string} percentValue */
  const font = percentValue => b.evaluate(`document.documentElement.style.fontSize = '${percentValue}'; true`);

  await phone(390, 844);

  await t.test('voucher card calm', async () => {
    await geh('gutscheine');
    await until(`!!document.querySelector('.voucher-row .voucher-actions')`, 'Gutscheine');
    const entry = await b.evaluate(`(() => { const w = (e) => Math.round(e.getBoundingClientRect().width);
      const button = [...document.querySelectorAll('.voucher-row .v-btn')].map(w);
      const [a, m] = [document.querySelector('.voucher-actions > .btn'), document.querySelector('.voucher-actions > .more-menu > summary')].map(e => e.getBoundingClientRect());
      const lower = ['queryAllBalances', 'exportVouchers'].map(k => w(document.querySelector('[data-click="' + k + '"]')));
      return { button: [...new Set(button)], nebeneinander: Math.round(a.top) === Math.round(m.top), same: Math.abs(a.width - m.width) < 2, lower: lower[0] === lower[1] }; })()`);
    assert.deepEqual(entry, { button: [44], nebeneinander: true, same: true, lower: true });
  });

  await phone(320, 640);
  await font('200%');

  await font('');
  await b.tab('Emulation.clearDeviceMetricsOverride');
  await settle();

  // Clean up here, not in t.after: there the pool from startApp ends first.
  await db.run("DELETE FROM global_settings WHERE key = 'gift_card_balance_lookup'");
  for (const row of smtpBefore)
    await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      row.key,
      row.value,
    ]);
});
