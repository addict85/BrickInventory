/**
 * The empty voucher list in real Chrome: on the wide two-column page the form stands beside it, so the
 * empty state offers no second „Gutschein hinzufügen“; on the phone the form follows below, and the
 * button brings the focus to its first field.
 *
 * Counter-checks (each alone, then reverted):
 *   A  in styles.css the rule hiding #vouchers-list .voucher-first at 1100 px removed → red: “1280 px …”
 *   B  the empty state's button with arg 'v-amount' instead of 'v-number' → red: “390 px …”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

/** @param {import('../helpers/app-browser').App['b']} b @param {number} width @param {number} height @param {boolean} phone */
async function size(b, width, height, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone });
}

test('the empty voucher list and its form', { concurrency: 1, timeout: 180_000 }, async t => {
  const a = await startApp(t, { name: `vouchers_empty_${process.pid}` });
  if (a.reason) return t.skip(a.reason);
  const { b, until, settle } = a;
  const BUTTON = `document.querySelector('#vouchers-list .empty-state [data-click="focusField"]')`;

  await t.test('1280 px: no second "add voucher" beside the form', async () => {
    await size(b, 1280, 900, false);
    await b.evaluate(`location.hash = '#/gutscheine'; true`);
    await until(`!!document.querySelector('#vouchers-list .empty-state')`, 'empty voucher list', 200);
    await settle();
    const m = await b.evaluate(`({ button: !!${BUTTON}?.checkVisibility(),
      field: document.getElementById('v-number').checkVisibility() })`);
    assert.deepEqual(m, { button: false, field: true });
  });

  await t.test('390 px: the button focuses the first field of the form', async () => {
    await size(b, 390, 844, true);
    await settle();
    assert.equal(await b.evaluate(`!!${BUTTON}?.checkVisibility()`), true, 'button hidden on the phone');
    await b.evaluate(`${BUTTON}.click(); true`);
    assert.equal(await b.evaluate(`document.activeElement?.id`), 'v-number');
  });
});
