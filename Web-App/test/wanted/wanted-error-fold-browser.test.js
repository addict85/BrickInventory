/**
 * A wishlist that fails to load shows its error above the fold, with the form collapsed, in the real browser, in the household on the phone.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  loadWanted() does not collapse the form in the error case → red:
 *      “wishlist: error 500 above the fold”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsPart } = require('../helpers/inventory');

test('wishlist error', { timeout: 300_000 }, async t => {
  const NAME = `r14_${process.pid}`,
    WAITING = `${NAME}_wartet`;
  const app = await startApp(t, {
    name: NAME,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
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

  await t.test('wishlist: error 500 above the fold', async () => {
    await b.evaluate(`(() => { const original = window.fetch; window.__echtFetch = original;
      window.fetch = (u, o) => String(u).includes('/api/v2/wanted?') ? Promise.resolve(new Response('{"success":false,"error":"kaputt"}', { status: 500, headers: { 'Content-Type': 'application/json' } })) : original(u, o);
      return true; })()`);
    try {
      await geh('merkliste');
      await until(`!!document.querySelector('#mk-list .error-state')`, 'Fehlerzustand');
      const row =
        await b.evaluate(`(() => { const f = document.querySelector('#mk-list .error-state').getBoundingClientRect();
        return { box: document.getElementById('mk-box').open, belowBar: f.top > document.querySelector('nav:not(.settings-nav)').getBoundingClientRect().top - 40 }; })()`);
      assert.deepEqual(row, { box: false, belowBar: false });
    } finally {
      await b.evaluate(`window.fetch = window.__echtFetch; true`);
    }
  });

  await phone(320, 640);
  await font('200%');

  await font('');
  await b.tab('Emulation.clearDeviceMetricsOverride');
  await settle();

  // Clean up here, not in t.after: there the pool from startApp ends first.
  for (const row of smtpBefore)
    await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      row.key,
      row.value,
    ]);
});
