/**
 * The set detail names the account the set belongs to, in the real browser.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  the owner line deleted in the set detail → red: “set detail names …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsSet, catalogSet } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('set detail owner', {
  concurrency: 1,
  timeout: 300_000,
}, async t => {
  const NAME = `r16_${process.pid}`,
    KIND = `${NAME}_kind`;
  const app = await startApp(t, {
    name: NAME,
    holding: async (db, uid) => {
      const kid = await patternHousehold(db, uid);
      // Occupied: Vitrine; empty: Regal Keller (patternCollection). A purchase in ARS with market price: for ARS
      // the ECB publishes no rate, not even in CI with network.
      const vitrine = (
        await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Vitrine Wohnzimmer') RETURNING id`, [
          uid,
        ])
      ).id;
      await db.run(`UPDATE sets SET storage_id = $2 WHERE user_id = $1 AND set_number = '10294-1'`, [uid, vitrine]);
      await catalogSet(db, '10497-1', { name: 'Galaxy Explorer', year: 2022, theme: 'Icons', pieces: 1254 });
      await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10497-1')`, [uid]);
      await db.run(
        `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, currency)
                  VALUES ($1, '10497-1', 1, 99.99, 'N', 'ARS')`,
        [uid],
      );
      await db.run(`INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
                  VALUES ('10497-1', 'N', 'EUR', 80, 90, 100, 90, 5, NOW()) ON CONFLICT (set_number, condition, currency_code, source) DO UPDATE SET avg_price = 90`);
      // Only for the sub-account: the set detail should name the owner.
      await catalogSet(db, '75313-1', { name: 'AT-AT', year: 2021, theme: 'Star Wars', pieces: 6785 });
      await holdsSet(db, kid, '75313-1', 1, { price: 700 });
    },
  });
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
    await sleep(400);
  };

  await geh('finanzen');
  await until(
    `document.querySelectorAll('[data-fin-kind="sets"] tbody tr').length >= 4 && document.getElementById('fin-sum').dataset.loaded === '1'`,
    'Finanztabelle',
  );

  await t.test('set detail names the account the set belongs to', async () => {
    await geh('sammlung/set/75313-1');
    await until(
      `document.getElementById('set-modal').classList.contains('open') && !document.querySelector('#set-modal .skeleton-row')`,
      'Set-Dialog',
    );
    assert.equal(await b.evaluate(text('#m-subtitle')), `75313-1 · Konto: ${KIND}`);
    await b.evaluate(klick('#set-modal [data-click="closeModal"]'));
  });
});
