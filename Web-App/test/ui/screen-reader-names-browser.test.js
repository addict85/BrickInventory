/**
 * Screen readers hear the logo and the card names once, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  aria-hidden removed from the header logo → red: “logo and card names
 *      once” (img “BIM 6+”)
 *   B  placeholder of the tile again role="img" aria-label=set name → red:
 *      “logo and card names once” (Titanic twice in the name)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

test('screen reader names', { timeout: 280_000 }, async t => {
  const NAME = `r12_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  /** @param {boolean} an */
  const phone = an =>
    b.tab(
      'Emulation.setDeviceMetricsOverride',
      an
        ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }
        : { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
    );

  await t.test('logo and card names once', async () => {
    await geh('sammlung');
    await until(`!!document.querySelector('#gallery .sc')`, 'Collection');
    await b.tab('Accessibility.enable');
    const { nodes } = await b.tab('Accessibility.getFullAXTree');
    /** @typedef {{ ignored?: boolean, name?: { value: string }, role?: { value: string } }} AxNode */
    /** @type {string[]} */
    const names = nodes
      .filter((/** @type {AxNode} */ n) => !n.ignored && n.name?.value)
      .map((/** @type {AxNode} */ n) => `${n.role?.value}: ${n.name?.value}`);
    assert.deepEqual(
      names.filter(n => /BIM|6\+/.test(n)),
      [],
      'the logo is not read aloud',
    );
    // Since UI review 22 only number and name; the rest is description.
    const card = names.find(n => n === 'button: 10294-1 Titanic');
    assert.ok(card, 'Tile Titanic as a button');
    assert.equal(card.match(/Titanic/g)?.length, 1, `Name once: ${card}`);
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await phone(true);
});
