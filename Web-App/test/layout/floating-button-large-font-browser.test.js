/**
 * At 200 % font the floating button stays compact, in the real browser, in the household on the phone.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  container rule (max-width: 15em) for the floating button ineffective
 *      → red: “floating button at 200 %”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsPart } = require('../helpers/inventory');
/** @param {string} sel */
const rect = sel => `(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect();
  return r ? { l: Math.round(r.left), r: Math.round(r.right), o: Math.round(r.top), u: Math.round(r.bottom), b: Math.round(r.width) } : null; })()`;
/**
 * @param {{ l: number; r: number; o: number; u: number; }} a
 * @param {{ l: number; r: number; o: number; u: number; }} b
 */
const cut = (a, b) => a.l < b.r && b.l < a.r && a.o < b.u && b.o < a.u;

test('floating button at 200 %', { timeout: 300_000 }, async t => {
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

  await t.test('floating button at 200 %', async () => {
    await geh('sammlung');
    await until(`document.querySelectorAll('#gallery .sc').length >= 4`, 'Kacheln');
    await font('200%');
    try {
      await b.evaluate(`scrollTo(0, 0); true`);
      await sleep(300);
      const button = await b.evaluate(rect('#tab-gallery .button-floating'));
      for (const sel of [
        '#gs',
        '#tab-gallery .brick-stats',
        '#tab-gallery .filter-button',
        // On the phone the toggle is the visible heading (UX check 19 M4).
        '#tab-gallery .collection-choice',
      ])
        assert.equal(cut(button, await b.evaluate(rect(sel))), false, `over ${sel}`);
    } finally {
      await font('');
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
