/**
 * A gift shows as a badge, not inside the price box, in the real browser, in the household.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  priceRow again with gift in the price box → red: “gift as a badge”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');

test('gift badge', { timeout: 280_000 }, async t => {
  const NAME = `r13_${process.pid}`,
    OTHERS = `r13x_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, db, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  buildAndRequire();
  const others = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [OTHERS, `${OTHERS}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [others]).catch(() => {}));

  await t.test('gift as a badge', async () => {
    const row =
      await b.evaluate(`(() => { const k = [...document.querySelectorAll('#gallery .sc')].find(x => x.textContent.includes('10300-1'));
      return { plakette: k.querySelector('.sbadges .gift-badge')?.textContent, price: k.querySelector('.price-badge').textContent }; })()`);
    assert.equal(row.plakette, 'Geschenk');
    assert.doesNotMatch(row.price, /Geschenk/);
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
});
