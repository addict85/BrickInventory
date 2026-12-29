/**
 * The finances in the real browser, in the household: a missing price without access to the price service is grey with the reason under the value
 * card instead of an alarm, and the purchase price label of a sub-account's chart is not cut off.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  (01.12.2026) priceStatusBadge without the branch for missing BrickLink access → red:
 *      “price missing without access to the price service: grey, the reason under the value card” (1 red
 *      triangle)
 *   B  (01.12.2026) showAccessHint() not called → red: the same test (no hint under the card)
 *   C  referenceLine without the space test at the top → red: “sub-account: purchase price
 *      label in the chart” (cut off at the top)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsSet } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');
const { LAYOUT } = require('../helpers/layout-measurement');
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('price status and chart', { timeout: 280_000 }, async t => {
  const NAME = `r13_${process.pid}`,
    KIND = `${NAME}_kind`,
    OTHERS = `r13x_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  buildAndRequire();
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  const others = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [OTHERS, `${OTHERS}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [others]).catch(() => {}));

  await t.test('price missing without access to the price service: grey, the reason under the value card', async () => {
    const count = `({ rot: document.querySelectorAll('#fin-tbl tbody .pst-err').length, grau: document.querySelectorAll('#fin-tbl [data-fin-kind="sets"] tbody .pst-empty').length })`;
    // The table of the previous visit is still there for a moment; wait until it marks all held sets.
    /** @param {number} sets */
    const chars = async sets => {
      await geh('sammlung');
      await geh('finanzen');
      await until(`(c => c.rot + c.grau === ${sets})(${count})`, `Finances with ${sets} sets marked`, 300);
      return b.evaluate(count);
    };
    // Without access to the price service nothing is fetched, so nothing failed: no alarm, but the reason.
    await holdsSet(db, app.uid, '60001-1', 1, { price: 20, addedAt: '2026-06-03T10:00:00Z' });
    assert.deepEqual(await chars(1), { rot: 0, grau: 1 }, 'missing access is no failed fetch');
    assert.match(await b.evaluate(text('#fin-access-hint')), /Ohne Zugang zum Preisdienst gibt es keine Marktpreise/);
    assert.equal(
      await b.evaluate(`!!document.querySelector('#fin-access-hint [data-click="openPriceServiceSettings"]')`),
      true,
      'an administrator gets the way to enter the access',
    );
    for (const nr of ['60002-1', '60003-1', '60004-1', '60005-1', '60006-1'])
      await holdsSet(db, app.uid, nr, 1, { price: 20, addedAt: '2026-06-03T10:00:00Z' });
    assert.deepEqual(await chars(6), { rot: 0, grau: 6 }, 'if it is missing almost everywhere, it is no alarm');
    await db.run(`DELETE FROM set_acquisitions WHERE user_id = $1 AND set_number LIKE '6000_-1'`, [app.uid]);
    await db.run(`DELETE FROM sets WHERE user_id = $1 AND set_number LIKE '6000_-1'`, [app.uid]);
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  await t.test('sub-account: purchase price label in the chart', async () => {
    const kid = (await db.get('SELECT id FROM users WHERE username = $1', [KIND])).id;
    await geh('sammlung');
    await geh('finanzen');
    await b.evaluate(
      `(() => { const s = document.getElementById('scope-finance'); s.value = '${kid}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
    await until(
      `/Kaufpreis .*210[.,]00/.test(document.querySelector('#portfolio-chart .cost-basis-line')?.textContent || '')`,
      'Kaufpreislinie',
      200,
    );
    const findings = (await b.evaluate(LAYOUT(true))).filter((/** @type {string} */ f) => /Diagramm/.test(f));
    assert.deepEqual(findings, []);
    assert.doesNotMatch(
      await b.evaluate(text('#portfolio-chart .cost-basis-line')),
      /gesamt|bewertete/,
      'short on the phone',
    );
    await b.evaluate(
      `(() => { const s = document.getElementById('scope-finance'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
  });
});
