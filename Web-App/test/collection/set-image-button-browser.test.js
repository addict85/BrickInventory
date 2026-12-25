/**
 * The set image in the set detail is a button and opens with the keyboard, in real Chrome.
 *
 * Counter-checks (measured 15.11.2026, each alone, bundle rebuilt):
 *   A  set image without a button again (img with role=button, no button) → red: “set image: button …”
 *      (no button around the image)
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

test('set image', { concurrency: 1, timeout: 420_000 }, async t => {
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

  await t.test('set image: button, can be opened with the keyboard', async () => {
    await size(b, 1280, 900, false);
    await closed('#/sammlung');
    await b.evaluate(`document.querySelector('#gallery [data-click="openModal"][data-arg="10294-1"]').click(); true`);
    await until(`/favicon\\.svg/.test(document.getElementById('m-img').getAttribute('src') || '')`, 'Set-Bild');
    const k = await b.evaluate(`(() => { const k = document.getElementById('m-img').parentElement; k.focus();
      return { tag: k.tagName, focused: document.activeElement === k, name: k.getAttribute('aria-label') }; })()`);
    assert.deepEqual(k, { tag: 'BUTTON', focused: true, name: 'Bild vergrössern' }, 'no button around the image');
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...enter });
    await b.tab('Input.dispatchKeyEvent', { type: 'char', text: '\r', ...enter });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
    await until(
      `/favicon\\.svg/.test(document.getElementById('lightbox-img').getAttribute('src') || '')`,
      'Bildansicht',
    );
    await b.evaluate(`document.getElementById('img-lightbox').click();
      document.querySelector('#set-modal [data-click="closeModal"]').click(); true`);
  });
});
