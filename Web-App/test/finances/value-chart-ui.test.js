/**
 * The value chart on the real bundle in jsdom: currency, cost basis line, axis break and a crosshair operable by keyboard; a
 * period without history keeps the chosen chip active.
 *
 * Counter-checks (measured on 30.10.2026, each made exactly its own case red):
 *   A  referenceLine not drawn in the value chart → red: “value chart”
 *   B  setChartPeriod again over all .period-btn → red: “period without
 *      history” (the chip “Alle” lost active)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');
const { overview, chart } = require('../helpers/overview');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
// jsdom formats “1.500 €” or “EUR 1’500” depending on the environment; compared without separators.
/** @param {string} s */
const num = s => {
  const o = s.replace(/[’'\s\u00a0]/g, '');
  return /,\d\d/.test(o) ? o.replace(/\./g, '').replace(/,/g, '.') : o;
};
const SETS = {
  '/v2/sets': {
    success: true,
    total: 2,
    themes: /** @type {unknown[]} */ ([]),
    sets: [
      {
        set_number: '10300-1',
        name: 'Back to the Future',
        year: 2022,
        theme: 'Icons / Modular Buildings Collection',
        quantity: 1,
        avg_purchase_price: 0,
        max_purchase_price: 0,
        purchase_total: 0,
        // The server no longer sends a percentage at purchase price 0; the tile must not show it even if it does.
        tile_price: 163.8,
        tile_pnl_pct: 1637000,
        tile_source: 'market',
        tile_value_total: 163.8,
      },
      {
        set_number: '21318-1',
        name: 'Tree House',
        year: 2019,
        theme: 'Ideas',
        quantity: 1,
        avg_purchase_price: 199.99,
        max_purchase_price: 199.99,
        purchase_total: 199.99,
        tile_price: 186.2,
        tile_pnl_pct: -6.9,
        tile_source: 'market',
        tile_value_total: 186.2,
      },
    ],
  },
  '/v2/finance/pnl': {
    success: true,
    currency: 'EUR',
    totals: { grand_total: '350', purchase: '199.99' },
    sets: /** @type {unknown[]} */ ([]),
  },
  '/v2/finance/valuation': {
    success: true,
    currency: 'EUR',
    totals: { min: '0', avg: '350', max: '0' },
    sets: [
      {
        set_number: '10300-1',
        name: 'Back to the Future',
        quantity: 1,
        purchase_price: 0,
        purchase_total: 0,
        avg_price: 163.8,
        value_total: 163.8,
        pnl_percent: /** @type {null} */ (null),
        acquisitions: [
          {
            id: 1,
            condition: 'N',
            quantity: 1,
            purchase_price: 0,
            purchase_total: 0,
            avg_price: 163.8,
            value_total: 163.8,
            pnl_percent: /** @type {null} */ (null),
          },
        ],
      },
    ],
  },
  '/v2/sets/10300-1': {
    success: true,
    set: { set_number: '10300-1', name: 'Back to the Future', year: 2022, quantity: 1 },
  },
  '/v2/sets/10300-1/acquisitions': {
    success: true,
    acquisitions: [{ id: 1, condition: 'N', quantity: 1, purchase_price: 0, created_at: '2026-06-01T10:00:00Z' }],
  },
  '/v2/sets/10300-1/price-history': {
    success: true,
    by_condition: { N: { market_price: 163.8, purchase_price: 0, pnl_percent: /** @type {null} */ (null) } },
  },
};

const moments = ['2026-08-01', '2026-09-01', '2026-10-01', '2026-10-29'];
const VALUES = [1700, 1750, 1720, 1850];
/** @param {number} v */
const frac = v => (v - 1500) / 400;
const HISTORY = overview({
  chart: chart({
    points: VALUES.map((value, i) => ({
      date: moments[i],
      value,
      x_frac: [0, 0.3443, 0.6721, 1][i],
      y_frac: frac(value),
    })),
    x_ticks: moments.slice(0, 3).map((date, i) => ({ date, x_frac: [0, 0.3443, 0.6721][i], label_kind: 'month' })),
    y_ticks: [1500, 1600, 1700, 1800, 1900].map(value => ({ value, frac: frac(value) })),
    reference_line: { value: 1568.98, frac: frac(1568.98) },
    change: { percent: 8.82, since: moments[0], from: 1700, to: 1850 },
  }),
});

test('value chart: currency, cost basis, axis break, crosshair via keyboard', async () => {
  const { w, d } = await openUi({
    ...SETS,
    '/v2/finance/overview': HISTORY,
  });
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#portfolio-chart svg'));
    const svg = d.querySelector('#portfolio-chart svg');
    const axisLine = [...svg.querySelectorAll('text[text-anchor="end"]')]
      .filter(t => +t.getAttribute('x') < 90)
      .map(text);
    assert.ok(axisLine.length >= 3 && axisLine.every(t => /€|EUR/.test(t)), `Axis: ${axisLine.join(' | ')}`);
    assert.match(num(text(svg.querySelector('.cost-basis-line'))), /^Kaufpreis(EUR)?1568\.98(€)?$/);
    assert.equal(svg.querySelector('.cost-basis-line line').getAttribute('stroke-dasharray'), '6 4');
    assert.ok(svg.querySelector('.axis-break'), 'the axis does not start at 0 and does not show that');
    assert.match(svg.getAttribute('aria-label'), /beginnt bei \D*1\D?500[.,]00/);
    svg.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const fk = svg.querySelector('.crosshair');
    assert.equal(fk.getAttribute('visibility'), 'visible');
    assert.match(num(text(fk.querySelector('.fk-text'))), /01\.?10\.?2026.*1720\.00/);
    assert.match(num(text(svg.parentElement.querySelector('.chart-announcement'))), /1720\.00/);
  } finally {
    w.close();
  }
});

test('period without history', async () => {
  const { w, d } = await openUi(
    {
      ...SETS,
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
    // Only an empty "Max" means no history at all; the default period is a month.
    { before: w => w.localStorage.setItem('bim_finance_period', 'max') },
  );
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#portfolio-chart .chart-empty'));
    assert.deepEqual(
      [...d.querySelectorAll('.period-choice .period-btn')].map(b => b.disabled),
      [true, true, true, true],
    );
    w.document.querySelector('.period-choice .period-btn[data-period="week"]').disabled = false;
    w.document.querySelector('.period-choice .period-btn[data-period="week"]').click();
    await tick(50);
    assert.ok(
      d.querySelector('#fin-filter [data-kind=""]').classList.contains('active'),
      'the chip „Alle“ lost its selection',
    );
  } finally {
    w.close();
  }
});
