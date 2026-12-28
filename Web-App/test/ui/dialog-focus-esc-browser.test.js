/**
 * A dialog opened directly (without a triggering control) returns the focus to the heading after Esc,
 * in the real browser, in the household on the phone. Esc inside a section of the set dialog closes the
 * dialog and leaves the section open, there and for the next set.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  fallback to the heading in dialogs.js gone → red: “focus after Esc on direct call”
 *   B  escapePressed() looks for `details[open]` again → red: “Esc in a section closes the dialog” (the
 *      section closes instead and stays closed)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold, holdsPart } = require('../helpers/inventory');

test('focus after Esc', { timeout: 300_000 }, async t => {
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
  /** @param {number} width @param {number} height */
  const phone = (width, height) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: 1, mobile: true });
  /** @param {string} percentValue */
  const font = percentValue => b.evaluate(`document.documentElement.style.fontSize = '${percentValue}'; true`);

  await phone(390, 844);

  await phone(320, 640);
  await font('200%');

  await t.test('focus after Esc on direct call', async () => {
    // Opened by its address, without a control that could take the focus back.
    await b.evaluate(`location.hash = '#/sammlung/set/10294-1'; true`);
    await until(
      `document.getElementById('set-modal')?.classList.contains('open') && !document.querySelector('#set-modal .skeleton-row')`,
      'Set-Dialog',
    );
    for (const type of ['rawKeyDown', 'keyUp'])
      await b.tab('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(`!document.getElementById('set-modal').classList.contains('open')`, 'Dialog zu');
    assert.equal(
      await b.evaluate(`document.activeElement?.closest('h1')?.dataset.tabTitle ?? document.activeElement?.tagName`),
      'gallery',
    );
  });

  await t.test('Esc in a section closes the dialog, not the section', async () => {
    await b.evaluate(`location.hash = '#/sammlung/set/10294-1'; true`);
    const open = `document.getElementById('set-modal')?.classList.contains('open') && !document.querySelector('#set-modal .skeleton-row')
      && !!document.getElementById('m-qty')`;
    await until(open, 'set dialog');
    await b.evaluate(`document.getElementById('m-qty').focus(); true`);
    const inSection = `document.activeElement?.closest('details.m-section')?.id`;
    assert.ok(await b.evaluate(inSection), 'the quantity stands in a section');
    for (const type of ['rawKeyDown', 'keyUp'])
      await b.tab('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(`!document.getElementById('set-modal').classList.contains('open')`, 'the dialog closes');
    await b.evaluate(`location.hash = '#/sammlung/set/10300-1'; true`);
    await until(open, 'the next set');
    assert.deepEqual(
      await b.evaluate(`[...document.querySelectorAll('#set-modal details.m-section:not([open])')].map(d => d.id)`),
      [],
      'no section closed by the key',
    );
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
  });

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
