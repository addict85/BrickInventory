/**
 * Registration without mail sending in the real browser, in the household on the phone: the administration shows the waiting account with an approve
 * button and the role „Administrator“, and the registration switch works without mail.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  approve button gone / role again „Admin“ / switch free without mail
 *      → each red: “administration: waiting account, switch without mail”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsPart } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const open = `getComputedStyle(document.getElementById('confirm-modal')).display !== 'none'`;

test('registration approval', { timeout: 300_000 }, async t => {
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
  const closed = async () => {
    await b.evaluate(klick('#cd-cancel'));
    await until(`!(${open})`, 'Dialog zu');
  };
  /** @param {number} width @param {number} height */
  const phone = (width, height) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: 1, mobile: true });
  /** @param {string} percentValue */
  const font = percentValue => b.evaluate(`document.documentElement.style.fontSize = '${percentValue}'; true`);

  await phone(390, 844);

  await phone(320, 640);
  await font('200%');

  await font('');
  await b.tab('Emulation.clearDeviceMetricsOverride');
  await settle();

  await t.test('administration: waiting account, switch without mail', async () => {
    await geh('verwaltung/benutzer');
    await until(
      `!!document.querySelector('#users-tbl tbody tr') && !document.getElementById('reg-mail-hint').hidden`,
      'Benutzerliste',
    );
    const row =
      await b.evaluate(`(() => { const line = [...document.querySelectorAll('#users-tbl tbody tr')].find(r => r.textContent.includes(${JSON.stringify(WAITING)}));
      const table = document.getElementById('users-tbl').innerText;
      return { waits: /wartet auf Bestätigung/.test(line.textContent), button: !!line.querySelector('[data-click="unlockAccount"]'),
        administrator: /Administrator/.test(table), admin: /\\bAdmin\\b/.test(table), toggle: document.getElementById('reg-enabled').disabled,
        hint: document.getElementById('reg-mail-hint').textContent }; })()`);
    assert.deepEqual(
      { ...row, hint: /E-Mail-Versand/.test(row.hint) },
      { waits: true, button: true, administrator: true, admin: false, toggle: true, hint: true },
    );
    assert.match(await b.evaluate(text('#ubadge')), new RegExp(`${NAME} \\(Administrator\\)`));
    await b.evaluate(
      `[...document.querySelectorAll('#users-tbl tbody tr')].find(r => r.textContent.includes(${JSON.stringify(WAITING)})).querySelector('[data-click="unlockAccount"]').click(); true`,
    );
    await until(open, 'Dialog');
    assert.equal(await b.evaluate(text('#cd-title')), `Konto «${WAITING}» freischalten?`);
    await closed();
  });

  // Clean up here, not in t.after: there the pool from startApp ends first.
  for (const row of smtpBefore)
    await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      row.key,
      row.value,
    ]);
});
