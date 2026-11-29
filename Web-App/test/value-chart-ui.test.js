/**
 * The value chart in finances — on the real bundle in jsdom, from /v2/finance/overview.
 *
 * Counter-checks (measured on 28.10.2026, again on 28.11.2026 against the overview):
 *   A  in showChart() the condition `!o.chart.enough_history` removed → red:
 *      “one data point: empty state instead of a line” (an <svg> stood there)
 *   B  _chartPeriod again 'week' → red: “preselection max, change with
 *      period” (the first query asked period=week)
 *   C  'finance.chart.too_few_title' removed from locales/en.js → red:
 *      “en: empty state translated” (German fallback)
 *   D  in portfolioChartSVG() x again by index (i / (n − 1)) → red: “points stand where the server
 *      placed them” (the middle point at 50 % instead of 67 %)
 *   E  in portfolioChartSVG() the reference line left out → red: “points stand …” (no
 *      .cost-basis-line)
 *   F  the y ticks again from niceSplit over the values → red: “points stand …” (the grid lines
 *      1'600 … 1'900 instead of the server's 1'500, 1'750, 2'000)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('./helpers/ui');
const { overview, chart } = require('./helpers/overview');

test('one data point: empty state instead of a line', async () => {
  const { w, d } = await openUi({
    '/v2/finance/overview': overview({
      chart: chart({
        enough_history: false,
        points: [{ date: '2026-11-28', value: 500, x_frac: 1, y_frac: 0.5 }],
        change: null,
      }),
    }),
  });
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#portfolio-chart .chart-empty, #portfolio-chart svg'));
    assert.equal(d.querySelector('#portfolio-chart svg'), null, 'A line is drawn');
    assert.match(d.querySelector('#portfolio-chart .chart-empty').textContent, /Noch zu wenig Verlauf/);
    assert.equal(d.getElementById('portfolio-pnl').textContent.trim(), '');
  } finally {
    w.close();
  }
});

test('preselection max, change with period', async () => {
  const { w, d, calls } = await openUi({ '/v2/finance/overview': overview() });
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#portfolio-chart svg'));
    const first = calls.find(a => a.url.includes('/v2/finance/overview'));
    assert.match(first.url, /period=max/, 'Vorwahl Max');
    assert.ok(d.querySelector('.period-btn[data-period="max"]').classList.contains('active'));
    const text = d.getElementById('portfolio-pnl').textContent.replace(/\s+/g, ' ');
    assert.match(text, /9,6\s?%/, `„${text}“`);
    assert.match(text, /seit 04\.09\.2026/, `„${text}“`);
  } finally {
    w.close();
  }
});

test('points stand where the server placed them, with its ticks and the cost basis line', async () => {
  const { w, d } = await openUi({ '/v2/finance/overview': overview() });
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#portfolio-chart svg'));
    const svg = d.querySelector('#portfolio-chart svg');
    // The area between the margins: the y axis line runs from its top to its bottom.
    const axis = [...svg.querySelectorAll('line')].find(l => l.getAttribute('x1') === l.getAttribute('x2'));
    const left = Number(axis.getAttribute('x1')),
      top = Number(axis.getAttribute('y1')),
      bottom = Number(axis.getAttribute('y2'));
    const right = Number(svg.getAttribute('data-surface')) + left;
    const pts = svg
      .querySelector('polyline')
      .getAttribute('points')
      .split(' ')
      .map(p => p.split(',').map(Number));
    const { points } = chart();
    assert.equal(pts.length, points.length);
    points.forEach((p, i) => {
      assert.ok(Math.abs(pts[i][0] - (left + p.x_frac * (right - left))) < 0.15, `x of point ${i}: ${pts[i][0]}`);
      assert.ok(Math.abs(pts[i][1] - (bottom - p.y_frac * (bottom - top))) < 0.15, `y of point ${i}: ${pts[i][1]}`);
    });
    const ref = svg.querySelector('.cost-basis-line line');
    assert.ok(ref, 'no cost basis line');
    assert.ok(Math.abs(Number(ref.getAttribute('y1')) - (bottom - 0.06 * (bottom - top))) < 0.15);
    assert.match(svg.querySelector('.cost-basis-line').textContent.replace(/\s+/g, ' '), /Kaufpreis 1\.529,98/);
    const grid = [...svg.querySelectorAll('text')]
      .map(t => t.textContent.replace(/\s/g, ' '))
      .filter(t => /€/.test(t) && !/Kaufpreis/.test(t));
    assert.deepEqual(grid, ['1.500 €', '1.750 €', '2.000 €']);
    const ticks = [...svg.querySelectorAll('text')].map(t => t.textContent).filter(t => /2026/.test(t));
    assert.deepEqual(ticks, ['Okt. 2026', 'Nov. 2026']);
    const dot = svg.querySelector('circle');
    assert.ok(Math.abs(Number(dot.getAttribute('cx')) - right) < 0.15, 'end dot at the last point');
  } finally {
    w.close();
  }
});

test('en: empty state translated', async () => {
  const { w, d } = await openUi(
    {
      '/v2/finance/overview': overview({
        chart: chart({
          enough_history: false,
          points: [],
          x_ticks: [],
          y_ticks: [],
          reference_line: null,
          change: null,
        }),
      }),
    },
    { language: 'en' },
  );
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#portfolio-chart .chart-empty'));
    assert.match(d.querySelector('#portfolio-chart .chart-empty').textContent, /^Not enough history yet/);
  } finally {
    w.close();
  }
});
