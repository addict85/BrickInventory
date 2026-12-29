/**
 * A language change rebuilds generated select fields, aria-labels and placeholders, in the real browser.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  locale() again with fallback 'de-CH' → red: “a language change rebuilds generated select fields,
 *      aria-label and placeholders” (placeholder “z. B. 79.99”)
 *   B  the listener on languageChanged in account-locations.js deleted → red:
 *      “a language change rebuilds generated select fields, aria-label and placeholders”
 *   C  data-i18n-aria not evaluated → red: the same test
 *   D  (measured) applySettings() in settings.js adopts the language of the cached settings again
 *      → red: the same test (the profile's reload undoes the switch back to German)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsSet, catalogSet } = require('../helpers/inventory');

test('language change', {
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
  /** @param {string} l */
  const language = async l => {
    await app.setLanguage(l);
  };

  // The add-set dialog joins the page with its first opening; afterwards it stays and is retranslated closed.
  await until(`!!document.querySelector('[data-click="openCapture"][data-arg="set"]')`, 'add button');
  await b.evaluate(`document.querySelector('[data-click="openCapture"][data-arg="set"]').click(); true`);
  await until(
    `!!document.getElementById('add-price') && document.querySelectorAll('#add-storage-sel option').length > 1`,
    'add-set dialog',
  );
  await b.evaluate(`document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`);
  await geh('finanzen');
  await until(
    `document.querySelectorAll('[data-fin-kind="sets"] tbody tr').length >= 4 && document.getElementById('fin-sum').dataset.loaded === '1'`,
    'Finanztabelle',
  );

  await t.test('a language change rebuilds generated select fields, aria-label and placeholders', async () => {
    const read = `({ konto: document.querySelector('#scope-gallery option[value="all"]')?.textContent,
      place: document.querySelector('#storage-gallery option[value=""]')?.textContent,
      none: document.querySelector('#add-storage-sel option')?.textContent,
      fresh: [...document.querySelectorAll('#add-storage-sel option')].pop()?.textContent,
      aria: document.getElementById('gs').getAttribute('aria-label'),
      price: document.getElementById('add-price').getAttribute('placeholder') })`;
    await language('en');
    assert.deepEqual(await b.evaluate(read), {
      konto: 'All accounts',
      place: 'All locations',
      none: 'No location',
      fresh: '＋ new location …',
      aria: 'Search sets',
      price: 'e.g. 79.99',
    });
    await language('de');
    assert.deepEqual(await b.evaluate(read), {
      konto: 'Alle Konten',
      place: 'Alle Lagerorte',
      none: 'Kein Lagerort',
      fresh: '＋ neuer Lagerort …',
      aria: 'Sets suchen',
      price: 'z. B. 79,99',
    });
  });
});
