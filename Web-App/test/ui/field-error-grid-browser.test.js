/**
 * In a two-column dialog each field error stands below its own field, in real Chrome.
 *
 * Counter-checks (measured 15.11.2026, each alone, bundle rebuilt):
 *   A  errorPlace() without the branch for grid cells → red: “field errors in the two-column dialog …”
 *      (message not below its field)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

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

test('field errors in the grid', { concurrency: 1, timeout: 420_000 }, async t => {
  const app = await startApp(t, {
    name: `r27_${process.pid}`,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      // A used copy beside each new one: a set only in new condition shows no badge, the
      // baseline and contrast checks need a visible one in every row.
      await db.run(`INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, created_at)
        SELECT user_id, set_number, 1, purchase_price, 'U', created_at FROM set_acquisitions WHERE condition = 'N'`);
      // An image delivered by the own server: only with an image is the zoom button usable.
      await db.run(`UPDATE set_catalog SET image_local = '/favicon.svg' WHERE set_number = '10294-1'`);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  /** @param {string} hash */
  const closed = async hash => {
    await b.evaluate(`location.hash = ${JSON.stringify(hash)}; scrollTo(0, 0); true`);
    await settle();
  };

  await t.test('field errors in the two-column dialog below their field', async () => {
    await size(b, 1280, 900, false);
    await b.tab('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await closed('#/sammlung');
    await b.evaluate(`document.querySelector('[data-click="openCapture"][data-arg="set"]').click(); true`);
    await until(`document.getElementById('add-set-modal').classList.contains('open')`, 'Dialog open');
    // The required number is checked first and alone; with it filled, quantity and price show their errors.
    /** @param {string[]} ids */
    const measure = ids =>
      b.evaluate(`${JSON.stringify(ids)}.map(id => {
      const f = (document.getElementById(id).closest('.price-with-currency') ?? document.getElementById(id)).getBoundingClientRect();
      const e = document.getElementById(id + '-error').getBoundingClientRect();
      return { id, links: Math.round(e.left - f.left), abstand: Math.round(e.top - f.bottom), breiter: e.width > f.width + 1 };
    })`);
    const visible = (/** @type {string} */ id) => `(e => !!e && !e.hidden)(document.getElementById('${id}-error'))`;
    await b.evaluate(`document.getElementById('btn-add').click(); true`);
    await until(visible('add-num'), 'Feldfehler Nummer');
    const m = await measure(['add-num']);
    await b.evaluate(`document.getElementById('add-num').value = '10294-1'; document.getElementById('add-qty').value = '0';
      document.getElementById('add-price').value = 'abc'; document.getElementById('btn-add').click(); true`);
    await until(visible('add-price'), 'Feldfehler Preis');
    m.push(...(await measure(['add-qty', 'add-price'])));
    for (const x of m) {
      assert.equal(x.links, 0, `${x.id}: message not below its field (${x.links} px offset)`);
      assert.ok(x.abstand >= 0 && x.abstand < 12, `${x.id}: ${x.abstand} px below the field`);
      assert.equal(x.breiter, false, `${x.id}: message wider than its column`);
    }
    await b.evaluate(`document.querySelector('[data-click="closeCapture"][data-arg="set"]').click(); true`);
  });
});
