/**
 * The finances in the real browser: the purchase price card names what it refers to, the value line has the accent
 * colour, and the chart grows with the font.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  in showMetrics the title again fixed „Kaufpreis gesamt“ and the
 *      subline „Summe der Kaufpreise“ → red: “purchase price card names its reference”
 *   B  (12.11.2026) finance.stat.purchase_of again „von {amount} Kaufpreis gesamt“ → red: “purchase price
 *      card names its reference” (the reference is not explained)
 *   C  the value line again fixed var(--chart-new) → red: “value line in the
 *      accent color”
 *   D  .chart-value again with max-height:180px, chartWidth again divides
 *      by the font size and fontFactor delivers 1 (the old state) →
 *      red: “chart grows with the font”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

test('finance cards and chart', { timeout: 280_000 }, async t => {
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

  await t.test('purchase price card names its reference', async () => {
    await geh('finanzen');
    await until(`!!document.querySelector('#fin-tbl .dt-sum tfoot')`, 'Finanzen geladen', 200);
    const row = await b.evaluate(`({ title: document.getElementById('fin-cost-basis-title').textContent.trim(),
      paid: document.getElementById('fin-paid').textContent,
      total: document.querySelector('#fin-tbl .dt-sum tfoot td.fin-footer-value').textContent.trim(),
      basis: document.getElementById('fin-basis').hidden })`);
    assert.equal(row.basis, false, 'test data: items without a market price');
    // Named briefly since UX check 25 (B2); what „bewertet“ means stands in the tooltip and below the cards.
    assert.equal(row.title, 'Bezahlt für bewertete Teile', 'purchase price card names its scope, not „gesamt“');
    // The sum of all purchases has its own card, the same number as under the tables (UX review 19 N4).
    assert.ok(row.paid.includes(row.total), `paid in total: ${row.paid} / ${row.total}`);
  });

  await t.test('value line in the accent color', async () => {
    await until(`!!document.querySelector('#portfolio-chart svg polyline')`, 'Wertdiagramm', 200);
    const color = await b.evaluate(`(() => { const h = document.documentElement, alt = h.getAttribute('data-theme');
      h.setAttribute('data-theme', 'werkbank'); const f = getComputedStyle(document.querySelector('#portfolio-chart svg polyline')).stroke;
      if (alt === null) h.removeAttribute('data-theme'); else h.setAttribute('data-theme', alt); return f; })()`);
    assert.equal(color, 'rgb(201, 150, 63)', 'value line in the accent colour (brass for the workbench theme)');
  });

  await t.test('chart grows with the font', async () => {
    // The scale of what is drawn (getScreenCTM), not the frame: with
    // max-height a shrunk image stands centered in a wide frame.
    const mass = `(() => { const svg = document.querySelector('#portfolio-chart svg');
      const k = svg.getScreenCTM().a;
      return { width: svg.viewBox.baseVal.width * k, container: document.getElementById('portfolio-chart').clientWidth,
        font: Math.min(...[...svg.querySelectorAll('text')].map(x => parseFloat(getComputedStyle(x).fontSize) * k)) }; })()`;
    const prior = await b.evaluate(mass);
    // The old image gone, so that what is newly drawn at 200 % is measured.
    await b.evaluate(
      `document.documentElement.style.fontSize = '200%'; document.getElementById('portfolio-chart').innerHTML = ''; true`,
    );
    await geh('sammlung');
    await geh('finanzen');
    await until(`!!document.querySelector('#portfolio-chart svg polyline')`, 'Wertdiagramm bei 200 %', 200);
    const later = await b.evaluate(mass);
    await b.evaluate(`document.documentElement.style.fontSize = ''; true`);
    assert.ok(later.width >= later.container * 0.95, `chart grows with the font: ${JSON.stringify(later)}`);
    assert.ok(later.font >= prior.font * 1.8, `chart grows with the font: ${prior.font} → ${later.font}`);
  });
});
