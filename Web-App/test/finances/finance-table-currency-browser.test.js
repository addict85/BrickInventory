/**
 * The finances in the real browser: the table fits the tablet and 200 % zoom without horizontal scrolling, numbers follow
 * the account, and a purchase in a foreign currency shows its price on the tile with the market value
 * named.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  .tw without position:relative AND the media rule for 641–1100 px
 *      deleted → red: “finance table without horizontal scrolling at 683, 820, 1024 and 1280 px” (page 913,
 *      1034, 1050 px wide at 683, 820, 1024 px). A alone stays green: the
 *      tablet rule already makes the table fit.
 *   B  only the media rule deleted → red: the same check (the table
 *      scrolls in its box, “Stand” lies outside)
 *   C  locale() again with fallback 'de-CH' → red: “number format …” and “foreign currency …”
 *   D  purchaseAmount() without the branch for original_purchase_total → red:
 *      “foreign currency and tile …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsSet, catalogSet } = require('../helpers/inventory');
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('finance table and currencies', {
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
  /** @param {number} w */
  const size = async (w, h = 900) => {
    await b.tab('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
  };
  /** @param {string} name */
  const receipt = async name => {
    if (!process.env.RECEIPT_DIR) return;
    const { data } = await b.tab('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(process.env.RECEIPT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.RECEIPT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
  };

  await geh('finanzen');
  await until(
    `document.querySelectorAll('[data-fin-kind="sets"] tbody tr').length >= 4 && document.getElementById('fin-sum').dataset.loaded === '1'`,
    'Finanztabelle',
  );

  await t.test('finance table without horizontal scrolling at 683, 820, 1024 and 1280 px', async () => {
    const error = [];
    for (const w of [683, 820, 1024, 1280]) {
      await size(w, w === 683 ? 450 : 900);
      await b.evaluate(`document.querySelector('[data-fin-kind="sets"]').scrollIntoView(); true`);
      await receipt(`finanzen-${w}`);
      const m = await b.evaluate(`(() => {
        const tw = document.querySelector('[data-fin-kind="sets"]'), state = [...tw.querySelectorAll('thead th')].filter(th => th.getBoundingClientRect().width > 0).pop();
        const wert = [...tw.querySelectorAll('thead th')].find(th => /Marktwert/.test(th.textContent));
        return { page: document.documentElement.scrollWidth, win: innerWidth, rollt: tw.scrollWidth - tw.clientWidth,
                 state: Math.round(state.getBoundingClientRect().right), wert: Math.round(wert.getBoundingClientRect().right),
                 rand: Math.round(tw.getBoundingClientRect().right) }; })()`);
      if (m.page > m.win) error.push(`${w}: Seite ${m.page} px breit`);
      if (m.rollt > 1) error.push(`${w}: Tabelle rollt ${m.rollt} px`);
      if (m.state > m.rand + 1 || m.wert > m.rand + 1)
        error.push(`${w}: Stand/Marktwert bei ${m.state}/${m.wert}, Rand ${m.rand}`);
    }
    assert.deepEqual(error, []);
    await size(1280);
  });

  await t.test('number format: a German account in EUR writes 1.234,56 €', async () => {
    const entryPrice = await b.evaluate(text('#fin-cost-basis'));
    assert.match(entryPrice.replace(/ /g, ' '), /^\d{1,3}(\.\d{3})*,\d{2} €$/, entryPrice);
    assert.equal(
      await b.evaluate(`navigator.language.startsWith('de-')`),
      false,
      'Precondition: browser without a German region',
    );
  });

  await t.test('foreign currency and tile: purchase price in ARS visible, market value named', async () => {
    const cell =
      await b.evaluate(`(() => { const tr = [...document.querySelectorAll('[data-fin-kind="sets"] tbody tr')].find(r => r.textContent.includes('Galaxy Explorer'));
      return tr.querySelector('td.price-cell').textContent.replace(/\\s+/g, ' ').trim(); })()`);
    assert.match(cell, /99,99\sARS.*nicht umgerechnet/);
    assert.equal(await b.evaluate(text('#fin-value-title')), 'Marktwert');
    assert.match(await b.evaluate(text('#fin-value-sub')), /^Zum mittleren Marktpreis/);
    assert.match(await b.evaluate(text('#fin-pnl-sub')), /Vergleichbar: \d+ von \d+ Positionen/);
    // Missing values look the same: dash with screen reader text, nowhere “Preis fehlt” as visible text.
    const visible = await b.evaluate(`[...document.querySelectorAll('#fin-tbl td')].filter(td => {
      const k = td.cloneNode(true); k.querySelectorAll('.vh').forEach(v => v.remove()); return /Preis fehlt/.test(k.textContent); }).length`);
    assert.equal(visible, 0);
  });
});
