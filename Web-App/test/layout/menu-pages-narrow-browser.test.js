/**
 * The pages behind the menu in real Chrome, in the household with a storage location: the voucher form saves on the right, and amount and currency of a price
 * alert stay on one line at 320 px.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  voucher buttons again in .row → red: “menu pages” (save on the left)
 *   B  .alert-item-amount as display:contents → red: “menu pages” (EUR at 320 px below the field)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;

/** @param {number | boolean} width @param {number} height @param {boolean | number} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

/** @param {string} hash @param {string} ready @param {string} was
 * @param {import('../helpers/app-browser').App} a
 */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function menuPages(_t, a) {
  const { b } = a;
  for (const [hash, sel] of [
    ['#/alarme', '#tab-alerts'],
    ['#/lagerorte', '#tab-locations'],
    ['#/gutscheine', '#tab-vouchers'],
    ['#/konto', '#tab-profile'],
  ]) {
    await go(a, hash, `document.querySelector('${sel}').classList.contains('active')`, hash);
    const without = await b.evaluate(`[...document.querySelectorAll('${sel} h2.stit')].filter(h => h.checkVisibility())
      .filter(h => !h.querySelector('svg')).map(h => h.textContent.trim())`);
    assert.deepEqual(without, [], `${hash}: card heading without an icon`);
  }
  // The main button stands at the bottom right of the form.
  await go(a, '#/gutscheine', `!!document.querySelector('[data-click="saveVoucher"]')?.checkVisibility()`, 'Voucher');
  const right = await b.evaluate(`(() => { const k = document.querySelector('[data-click="saveVoucher"]');
    const f = document.getElementById('v-number').getBoundingClientRect();
    return [k.getBoundingClientRect().right, document.getElementById('v-number').closest('.sform, .ssec').getBoundingClientRect().right, f.right]; })()`);
  assert.ok(right[0] > right[2] - 2 || right[1] - right[0] < 40, `save not on the right: ${right}`);
  // Amount and currency of the price alert on one line, even when narrow.
  await size(b, 320, 700, true);
  try {
    await go(a, '#/alarme', `!!document.querySelector('#alerts-list .alert-item-field')`, 'Alarme');
    const situation =
      await b.evaluate(`(() => { const f = document.querySelector('#alerts-list .alert-item-field').getBoundingClientRect(),
      w = document.querySelector('#alerts-list .alert-item-currency').getBoundingClientRect();
      return { fieldTop: f.top, fieldBottom: f.bottom, wMiddle: (w.top + w.bottom) / 2, wLinks: w.left, fieldRight: f.right }; })()`);
    assert.ok(
      situation.wMiddle > situation.fieldTop && situation.wMiddle < situation.fieldBottom,
      `EUR not next to the field: ${JSON.stringify(situation)}`,
    );
    assert.ok(situation.wLinks >= situation.fieldRight, 'EUR not to the right of the field');
  } finally {
    await size(b, 1280, 900, false);
  }
}

test('menu pages', { concurrency: 1, timeout: 400_000 }, async t => {
  const name = `r22_${process.pid}`;
  const a = await startApp(t, {
    name,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      await db.run(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Regal')`, [uid]);
      // A job, so that „Einzelne Aufträge“ appears as an expandable list.
      await db.run(`INSERT INTO jobs (type, due_at) VALUES ('account_files', NOW() + interval '5 hours')`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'account_files' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App, name: string) => Promise<void>][]} */
  const checks = [['menu pages', menuPages]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
