/**
 * The price history in the set detail spans the full width, in real Chrome, in the household with a storage location.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  #m-price-chart back inside .m-links → red: “set detail: price history across the full width”
 *      (chart narrower than the fields column again)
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
async function setDetail(_t, a) {
  const { b, until } = a;
  for (const [width, phone] of [
    [1280, false],
    [390, true],
  ]) {
    await size(b, width, phone ? 844 : 900, phone);
    await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="21318-1"]')`, 'Sammlung');
    await b.evaluate(`document.querySelector('#gallery .sc[data-arg="21318-1"]').click(); true`);
    await until(
      `!!document.querySelector('#m-det .dr') && !!document.querySelector('#m-sparkline-content svg')`,
      'Preisverlauf',
    );
    const l = await b.evaluate(`(() => { const r = s => document.querySelector(s).getBoundingClientRect().toJSON();
      const lines = [...document.querySelectorAll('#m-det .dr')].map(z => z.getBoundingClientRect().toJSON());
      return { image: r('#m-img'), chart: r('#m-price-chart'), det: r('#m-det .dr'), last: lines.at(-1) }; })()`);
    assert.ok(
      l.chart.top >= l.image.bottom && l.chart.top >= l.last.bottom,
      `price history not below image and fields: ${JSON.stringify(l)}`,
    );
    if (!phone)
      assert.ok(
        l.chart.left <= l.image.left + 1 && l.chart.right >= l.det.right - 1,
        `price history not full width: ${JSON.stringify(l)}`,
      );
    await b.evaluate(CLOSE);
  }
  await size(b, 1280, 900, false);
}

test('set detail price history', { concurrency: 1, timeout: 400_000 }, async t => {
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
  const checks = [['set detail: price history across the full width', setDetail]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
