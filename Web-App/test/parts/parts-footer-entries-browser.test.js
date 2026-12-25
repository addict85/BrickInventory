/**
 * The footer of the parts names entries, so its number does not contradict the parts count, in the real browser.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  the footer of the parts again with parts.stat.types → red: “parts
 *      footer names entries”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

test('parts footer', { timeout: 280_000 }, async t => {
  const app = await startApp(t, { name: `r11_${process.pid}`, holding: patternCollection, allDesigns: true });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until } = app;
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };

  await t.test('parts footer names entries', async () => {
    await geh('teile');
    await until(`/\\d/.test(document.getElementById('parts-sentinel')?.textContent || '')`, 'Teileliste', 200);
    const fuss = await b.evaluate(`document.getElementById('parts-sentinel').textContent`);
    assert.match(fuss, /Einträge aus Sets \(Teil × Farbe\)/);
    assert.doesNotMatch(fuss, /Teilesorten/);
  });
});
