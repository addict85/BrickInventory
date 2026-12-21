/**
 * A /v2/finance/overview response for UI tests: every field the page shows carries a value of its own,
 * so a test sees whether the page shows the server's number or one of its own. Parts are replaced
 * per key; the route's contract checks the result (helpers/ui.js).
 */

/** A chart over three months with the cost basis below the curve. */
function chart(over = {}) {
  return {
    period: 'max',
    resolution: 'month',
    enough_history: true,
    points: [
      { date: '2026-09-04', value: 1700, x_frac: 0, y_frac: 0.4 },
      { date: '2026-10-31', value: 1800, x_frac: 0.67, y_frac: 0.6 },
      { date: '2026-11-28', value: 1863.9, x_frac: 1, y_frac: 0.7278 },
    ],
    x_ticks: [
      { date: '2026-10-01', x_frac: 0.3214, label_kind: 'month' },
      { date: '2026-11-01', x_frac: 0.6905, label_kind: 'month' },
    ],
    y_ticks: [
      { value: 1500, frac: 0 },
      { value: 1750, frac: 0.5 },
      { value: 2000, frac: 1 },
    ],
    reference_line: { value: 1529.98, frac: 0.06 },
    change: { percent: 9.64, since: '2026-09-04', from: 1700, to: 1863.9 },
    ...over,
  };
}

/** @param {Record<string, any>} [over] top-level parts to replace (cards, positions, chart …) */
function overview(over = {}) {
  return {
    success: true,
    as_of: '2026-11-28T10:00:00.000Z',
    currency: 'EUR',
    prices_oldest_at: '2026-11-25T08:00:00.000Z',
    cards: {
      cost_basis: 1529.98,
      market_value: 1863.9,
      pnl_amount: 333.92,
      pnl_percent: 21.8,
      total_paid: 1968.94,
      total_market_value: 1908.9,
      cost_partial: true,
      value_partial: true,
    },
    positions: {
      total: 11,
      valued: 4,
      without_market_price: 6,
      without_purchase_price: 1,
      estimated_purchase_prices: 2,
      foreign_currency_purchases: 0,
    },
    excluded: { without_market_price_cost: 438.96, without_purchase_price_value: 45 },
    sections: {
      sets: { purchase: 1929.94, value: 1908.9 },
      parts: { purchase: 30, value: 0 },
      figs: { purchase: 9, value: 0 },
    },
    price_range: { min: 1611.25, avg: 1863.9, max: 2240.4 },
    day_change: /** @type {number | null} */ (null),
    chart: chart(over.chart),
    ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'chart')),
  };
}

/** Nothing recorded yet: the overview of an empty collection, as the server sends it. */
function emptyOverview() {
  return overview({
    prices_oldest_at: null,
    cards: {
      cost_basis: null,
      market_value: 0,
      pnl_amount: null,
      pnl_percent: null,
      total_paid: 0,
      total_market_value: 0,
      cost_partial: false,
      value_partial: false,
    },
    positions: {
      total: 0,
      valued: 0,
      without_market_price: 0,
      without_purchase_price: 0,
      estimated_purchase_prices: 0,
      foreign_currency_purchases: 0,
    },
    excluded: { without_market_price_cost: 0, without_purchase_price_value: 0 },
    sections: { sets: { purchase: 0, value: 0 }, parts: { purchase: 0, value: 0 }, figs: { purchase: 0, value: 0 } },
    price_range: null,
    day_change: null,
    chart: chart({ enough_history: false, points: [], x_ticks: [], y_ticks: [], reference_line: null, change: null }),
  });
}

/** A /v2/finance/curve response: the chart of a period change. @param {Record<string, any>} [over] chart parts */
function curve(over = {}) {
  return { success: true, as_of: '2026-11-28T10:00:00.000Z', currency: 'EUR', chart: chart(over) };
}

module.exports = { overview, chart, emptyOverview, curve };
