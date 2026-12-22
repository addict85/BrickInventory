/**
 * The finances in real Chrome, in the household (patternHousehold, sub-account with a long name): opened without a connection they show no empty cards and lock the period buttons;
 * on the phone each row names purchase price, market value and colour; the legend stays together.
 *
 * Counter-checks (measured 13.11.2026, each alone, bundle rebuilt):
 *   A  financeFailed() again with “Keine Verbindung” in the cards → red: “finances without connection”;
 *      `byId('fin-sum').hidden = true` removed → red: same place (“cards without number”)
 *   B  financeFailed() without locking the period buttons → red: same place (buttons operable)
 *   C  belowPurchase() returns '' → red: “finances on the phone” (no purchase price below the name)
 *   D  the value cell without the withoutMarket note → red: same place (value without “no market price”)
 *   E  rowsButton() without <span> around the content → red: same place (0 px between “4” and “(Schwarz)”)
 *   F  legend() again as one sentence without .legend-entry → red: “legend stays together”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
const NETWORK = { latency: 0, downloadThroughput: -1, uploadThroughput: -1 };

/** @param {number} width
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height = 900) {
  const mobileView = width <= 640;
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: mobileView,
  });
}

/** First, while the finances have never loaded: this is how it looks to whoever opens the tab offline.
 * @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function financesOffline(_t, a) {
  const { b, until, settle } = a;
  await b.tab('Network.emulateNetworkConditions', { offline: true, ...NETWORK });
  try {
    await b.evaluate(`document.querySelector('.ntab[data-tab="finance"]').click(); true`);
    // Since round 24 (M2) the error stands at the top of the chart box, the cards drop away.
    await until(`!!document.querySelector('#portfolio-chart .error-state')`, 'Error state at the top');
    const row = await b.evaluate(`({
      karten: document.getElementById('fin-sum').checkVisibility() ? 'sichtbar' : 'weg',
      hints: document.querySelectorAll('#tab-finance .fval-hint').length,
      retry: [...document.querySelectorAll('#tab-finance [data-click="loadFinance"], #tab-finance [data-click="loadPortfolioChart"]')].filter(e => e.checkVisibility()).length,
      zeitraum: [...document.querySelectorAll('.period-choice .period-btn')].map(k => k.disabled) })`);
    assert.equal(row.karten, 'weg', 'Cards without a number');
    assert.equal(row.hints, 0, '„Keine Verbindung“ in the cards');
    assert.equal(row.retry, 1, 'exactly one „Erneut versuchen“');
    assert.deepEqual(row.zeitraum, [true, true, true, true], 'Period buttons usable');
  } finally {
    await b.tab('Network.emulateNetworkConditions', { offline: false, ...NETWORK });
  }
  // Back on the network the list loads by itself; otherwise the button helps.
  await b.evaluate(`document.querySelector('#tab-finance [data-click="loadFinance"]')?.click(); true`);
  await until(`!!document.querySelector('#fin-tbl [data-fin-kind="sets"] tfoot')`, 'Finances after reload', 200);
  await until(
    `[...document.querySelectorAll('.period-choice .period-btn')].every(k => !k.disabled)`,
    'Period free again',
  );
  await settle();
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function financesPhone(_t, a) {
  const { b, until, settle } = a;
  await size(b, 390, 844);
  try {
    await b.evaluate(`document.querySelector('.ntab[data-tab="finance"]').click(); true`);
    await until(`!!document.querySelector('#fin-tbl [data-fin-kind="figs"] tbody tr')`, 'Finances with minifigs', 200);
    await settle();
    /** @param {string} name */
    const row = name =>
      b.evaluate(`(() => { const r = [...document.querySelectorAll('#fin-tbl tbody tr')].find(x => x.textContent.includes(${JSON.stringify(name)}));
      const view = e => !!e && e.checkVisibility() && e.getBoundingClientRect().width > 0;
      const u = r.querySelector('.fin-sub'), w = r.querySelector('.fin-value'), g = r.querySelector('.fin-guv');
      return { sub: view(u) ? u.innerText.replace(/\\s+/g, ' ').trim() : '', wert: w.innerText.replace(/\\s+/g, ' ').trim(), pnl: view(g) ? g.innerText.trim() : null }; })()`);
    const titanic = await row('Titanic');
    assert.match(titanic.sub, /Kaufpreis 679,99 €/, 'set without purchase price below the name');
    const doc = await row('Doc Brown');
    assert.match(doc.sub, /Kaufpreis 9,00 €/, 'minifig without purchase price below the name');
    assert.equal(doc.wert, 'kein Marktpreis');
    assert.equal(doc.pnl, null, 'second dash next to the value');
    // N1: between “Brick 2 x 4” and “(Schwarz)” there is a word space.
    const gap =
      await b.evaluate(`(() => { const k = [...document.querySelectorAll('#fin-tbl [data-fin-kind="parts"] .row-open')].find(x => x.textContent.includes('(Schwarz)'));
      const farbe = [...k.querySelectorAll('span')].find(s => s.textContent.trim() === '(Schwarz)');
      const w = document.createTreeWalker(k, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode()) && !n.textContent.includes('Brick'));
      const r = document.createRange(); const i = n.textContent.indexOf('4'); r.setStart(n, i); r.setEnd(n, i + 1);
      const a = r.getBoundingClientRect(), f = farbe.getClientRects()[0];
      // On the next line the wrap is the gap.
      return Math.abs(f.top - a.top) > 3 ? 99 : f.left - a.right; })()`);
    assert.ok(gap >= 2, `${gap} px between „4“ and „(Schwarz)“`);
  } finally {
    await size(b, 1280);
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function legendTogether(_t, a) {
  const { b, until } = a;
  await b.evaluate(`document.querySelector('.ntab[data-tab="finance"]').click(); true`);
  await until(`!!document.querySelector('#fin-tbl .fin-legend')`, 'Legend');
  try {
    for (const width of [700, 820, 1000, 1280]) {
      await size(b, width);
      await until(`innerWidth === ${width}`, 'Window size');
      const l =
        await b.evaluate(`(() => { const e = [...document.querySelectorAll('#fin-tbl .fin-legend .legend-entry')];
        return { n: e.length, chars: e.filter(x => x.querySelector('.legend-char')).length,
          separate: e.filter(x => new Set([...x.getClientRects()].map(r => Math.round(r.top))).size > 1
            || Math.abs(x.querySelector('.legend-char').getBoundingClientRect().top - x.getBoundingClientRect().top) > 8).map(x => x.textContent.trim()) }; })()`);
      assert.equal(l.n, 2, `${width} px: entries`);
      assert.equal(l.chars, 2, `${width} px: symbols`);
      assert.deepEqual(l.separate, [], `${width} px: symbol and text separated`);
    }
  } finally {
    await size(b, 1280);
  }
}

test('finances on the phone', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r20_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [
    ['finances without connection', financesOffline],
    ['finances on the phone', financesPhone],
    ['legend stays together', legendTogether],
  ];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
