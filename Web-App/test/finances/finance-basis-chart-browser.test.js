/**
 * The finances in real Chrome, in the household (patternHousehold): without a connection the period buttons are locked, the calculation basis is
 * named, and the value chart keeps its reference line legend below the curve at 320 px.
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  styles.css without `.period-btn:disabled` → red: “finances without connection”
 *   B  finances.js always with 'finance.basis.computed' → red: “calculation basis”
 *   C  portfolioChartSVG() without a legend (legendBelow = false) → red: “reference line at 320 px”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const NETWORK = { latency: 0, downloadThroughput: -1, uploadThroughput: -1 };

/** @param {number} width
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height = 900) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: width <= 640,
  });
}
/** @param {string} tab
 * @param {import('../helpers/app-browser').App['b']} b
 */
const switchTab = (b, tab) =>
  b.evaluate(`document.querySelector('.ntab[data-tab="${tab}"]').click(); scrollTo(0, 0); true`);

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function financesOffline(_t, a) {
  const { b, until } = a;
  await b.tab('Network.emulateNetworkConditions', { offline: true, ...NETWORK });
  try {
    await switchTab(b, 'finance');
    await until(`!!document.querySelector('#portfolio-chart .error-state')`, 'Diagramm nicht verfügbar');
    const k = await b.evaluate(`[...document.querySelectorAll('.period-choice .period-btn')].map(k => {
      const s = getComputedStyle(k); return { out: k.disabled, coverage: +s.opacity, zeiger: s.cursor }; })`);
    assert.equal(k.length, 4);
    for (const row of k) {
      assert.equal(row.out, true, 'period button operable');
      assert.ok(
        row.coverage < 1 && row.zeiger === 'not-allowed',
        `disabled looks like operable: ${JSON.stringify(row)}`,
      );
    }
  } finally {
    await b.tab('Network.emulateNetworkConditions', { offline: false, ...NETWORK });
  }
  await b.evaluate(`document.querySelector('#fin-tbl [data-click="loadFinance"]')?.click(); true`);
  await until(`!!document.querySelector('#fin-tbl [data-fin-kind="sets"] tfoot')`, 'Finanzen nach dem Neuladen', 200);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function calculationBasis(_t, a) {
  const { b, until } = a;
  await switchTab(b, 'finance');
  await until(
    `!!document.querySelector('#fin-tbl [data-fin-kind="sets"] tbody tr') && !document.getElementById('fin-basis').hidden`,
    'Basiszeile',
  );
  const entry = await b.evaluate(`({ basis: ${text('#fin-basis')},
    lines: [...document.querySelectorAll('#fin-tbl [data-fin-kind] tbody tr')].length })`);
  const from = Number(/von (\d+) Positionen/.exec(entry.basis)?.[1]);
  assert.ok(from > 0, `no number in „${entry.basis}“`);
  // The table shows a row per purchase and account, the note counts positions: the server's count.
  assert.ok(entry.lines > from, `test setup: ${entry.lines} rows, ${from} items`);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function referenceLineNarrow(_t, a) {
  const { b, until, settle } = a;
  await size(b, 320, 800);
  await b.evaluate(`document.documentElement.style.setProperty('font-size', '200%', 'important'); true`);
  try {
    await switchTab(b, 'finance');
    await until(`!!document.querySelector('#portfolio-chart svg.chart-value')`, 'Wertkurve');
    await b.evaluate(`document.querySelector('.period-choice [data-arg="max"]').click(); true`);
    await until(`!!document.querySelector('#portfolio-chart svg.chart-value')`, 'Wertkurve neu');
    await settle();
    const d = await b.evaluate(`(() => { const s = document.querySelector('#portfolio-chart svg.chart-value');
      const flaeche = s.querySelector('polyline').getBoundingClientRect();
      const leg = s.querySelector('[data-legend="basis"] text');
      return { inImage: [...s.querySelectorAll('.cost-basis-line text')].map(t => t.textContent),
        legend: leg?.textContent.replace(/\\s+/g, ' ') ?? '', legTop: leg?.getBoundingClientRect().top ?? 0,
        surfaceBottom: flaeche.bottom }; })()`);
    assert.deepEqual(d.inImage, [], 'multi-line label above the curve');
    assert.match(d.legend, /^Kaufpreis/);
    assert.ok(d.legTop > d.surfaceBottom, `legend ${d.legTop} px, curve ends ${d.surfaceBottom} px`);
  } finally {
    await b.evaluate(`document.documentElement.style.removeProperty('font-size'); true`);
    await size(b, 1280);
  }
}

test('finances', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [
    ['finances without connection', financesOffline],
    ['calculation basis', calculationBasis],
    ['reference line at 320 px', referenceLineNarrow],
  ];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
