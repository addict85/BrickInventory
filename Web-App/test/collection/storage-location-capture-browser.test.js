/**
 * A new storage location is available when capturing a set, while the filter only shows occupied ones,
 * in the real browser.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  loadLocations() fills the select from /v2/storage again → red:
 *      “new storage location …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsSet, catalogSet } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;

test('storage locations', {
  concurrency: 1,
  timeout: 300_000,
}, async t => {
  const NAME = `r16_${process.pid}`;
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

  await t.test('a new storage location is available when capturing, the filter only shows occupied ones', async () => {
    await geh('lagerorte');
    await until(
      `!!document.getElementById('storage-new') && !!document.querySelector('#storage-list .location-input')`,
      'Storage locations',
    );
    await b.evaluate(
      `document.getElementById('storage-new').value = 'Dachboden Kiste 3'; ${klick('[data-click="createLocation"]')}`,
    );
    await until(
      `[...document.querySelectorAll('#storage-list .location-input')].some(e => e.value === 'Dachboden Kiste 3')`,
      'new location in the list',
    );
    // The add-set dialog joins the page with its first opening (views on demand): its list is filled then.
    await geh('sammlung');
    await until(`!!document.querySelector('[data-click="openCapture"][data-arg="set"]')`, 'collection');
    await b.evaluate(klick('[data-click="openCapture"][data-arg="set"]'));
    await until(
      `[...document.querySelectorAll('#add-storage-sel option')].some(o => o.value === 'Dachboden Kiste 3')`,
      'new location in the selection',
    );
    const row =
      await b.evaluate(`({ selection: [...document.querySelectorAll('#add-storage-sel option')].map(o => o.value).filter(Boolean),
      filter: [...document.querySelectorAll('#storage-gallery option')].map(o => o.value).filter(Boolean) })`);
    assert.deepEqual(row.selection.slice().sort(), ['Dachboden Kiste 3', 'Regal Keller', 'Vitrine Wohnzimmer']);
    assert.deepEqual(row.filter, ['Vitrine Wohnzimmer']);
  });
});
