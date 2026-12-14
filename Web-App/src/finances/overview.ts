import type { Viewer } from '../household';
import type { Scope } from './calculation/prices';
import { profitLossSnapshot, type Position } from './calculation/profitLoss';
import { valueCurve, PERIODS, type Period } from './portfolio/curve';
import { niceTicks, timeFraction, timeTicks } from './portfolio/axes';
import { inTenThousandths, toCents } from '../contract/money';
import type { FinancesContext } from './context';

const money = (v: number) => toCents(inTenThousandths(v) ?? 0);
const sum = (ps: Position[], unit: (p: Position) => number) =>
  toCents(ps.reduce((total, p) => total + (inTenThousandths(unit(p)) ?? 0) * (p.quantity || 1), 0));

export const periodFrom = (v: unknown): Period => ((PERIODS as readonly unknown[]).includes(v) ? (v as Period) : 'max');

/** The positions the cards, the price range and the chart all cover: those with a purchase AND
 * a market price; without a single one, every position with a market price (then no P/L). */
function basisOf(positions: Position[]) {
  const valued = positions.filter(p => p.purchase_price != null && p.purchase_price >= 0 && p.current_price > 0);
  return valued.length
    ? { valued: true, rows: valued }
    : { valued: false, rows: positions.filter(p => p.current_price > 0) };
}

function cardsOf(basis: ReturnType<typeof basisOf>, totals: { purchase: string; grand_total: string }) {
  const totalPaid = Number(totals.purchase),
    totalValue = Number(totals.grand_total);
  const marketValue = sum(basis.rows, p => p.current_price);
  const cost = basis.valued ? sum(basis.rows, p => p.purchase_price ?? 0) : null;
  // From the two rounded amounts, so that cost + P/L is exactly the market value shown.
  const pnl = cost === null ? null : money(marketValue - cost);
  return {
    cost_basis: cost,
    market_value: marketValue,
    pnl_amount: pnl,
    pnl_percent: cost !== null && cost > 0 && pnl !== null ? Math.round((pnl / cost) * 1000) / 10 : null,
    total_paid: totalPaid,
    total_market_value: totalValue,
    cost_partial: cost !== null && Math.abs(totalPaid - cost) >= 0.005,
    value_partial: basis.valued && Math.abs(totalValue - marketValue) >= 0.005,
  };
}

/** The chart in fractions of its area; ticks on both axes include the reference line. */
function chartOf(
  points: { date: string; value: number }[],
  resolution: 'day' | 'month',
  period: Period,
  reference: number | null,
) {
  if (!points.length)
    return {
      period,
      resolution,
      enough_history: false,
      points: [],
      x_ticks: [],
      y_ticks: [],
      reference_line: null,
      change: null,
    };
  const values = points.map(p => p.value);
  const bounds = reference !== null ? [...values, reference] : values;
  const ticks = niceTicks(Math.min(...bounds), Math.max(...bounds));
  const lo = ticks[0]!,
    hi = ticks.at(-1)!;
  const yFrac = (v: number) => Math.round(((v - lo) / (hi - lo)) * 10000) / 10000;
  const first = points[0]!,
    last = points.at(-1)!;
  const xFrac = timeFraction(first.date, last.date);
  const enough = points.length >= 2;
  return {
    period,
    resolution,
    enough_history: enough,
    points: points.map(p => ({ date: p.date, value: p.value, x_frac: xFrac(p.date), y_frac: yFrac(p.value) })),
    x_ticks: timeTicks(first.date, last.date).map(t => ({ ...t, x_frac: xFrac(t.date) })),
    y_ticks: ticks.map(v => ({ value: v, frac: yFrac(v) })),
    reference_line: reference === null ? null : { value: reference, frac: yFrac(reference) },
    change:
      enough && first.value > 0
        ? {
            percent: Math.round(((last.value - first.value) / first.value) * 10000) / 100,
            since: first.date,
            from: first.value,
            to: last.value,
          }
        : null,
  };
}

/** Today's market value against the last recorded day before it; null without such a day. */
function dayChange(points: { date: string; value: number }[]) {
  if (points.length < 2) return null;
  const before = points.at(-2)!.value,
    now = points.at(-1)!.value;
  const amount = money(now - before);
  return {
    amount,
    percent: before > 0 ? Math.round((amount / before) * 10000) / 100 : null,
    since: points.at(-2)!.date,
  };
}

/** The lowest, average and highest market value of the basis today; the average is the market value. */
function priceRange(rows: Position[]) {
  return {
    min: sum(rows, p => p.min_price),
    avg: sum(rows, p => p.current_price),
    max: sum(rows, p => p.max_price),
  };
}

/** ONE snapshot per request: cards, counts, price range and chart from the same calculation,
 * so the chart's last point is the market value of the cards and both apps show one picture. */
export async function financeOverview(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope, period: Period) {
  const snap = await profitLossSnapshot(k, viewerId, idsChoice);
  const t = snap.totals;
  const basis = basisOf(snap.positions);
  const cards = cardsOf(basis, t);
  const curve = await valueCurve(k, snap.currency, basis.rows, period, cards.market_value);
  // A chart by month has no yesterday; the day change always comes from the daily curve.
  const daily =
    curve.resolution === 'day' ? curve : await valueCurve(k, snap.currency, basis.rows, 'week', cards.market_value);
  const oldest = basis.rows
    .map(p => p.trace.pricedAt)
    .filter((d): d is Date => d != null)
    .reduce<Date | null>((a, d) => (!a || d < a ? d : a), null);
  return {
    as_of: new Date(k.clock.now()).toISOString(),
    currency: snap.currency,
    prices_oldest_at: oldest ? oldest.toISOString() : null,
    cards,
    positions: {
      total: t.positions,
      valued: t.positions_valued,
      without_market_price: t.positions_without_market_price,
      without_purchase_price: t.positions_without_purchase_price,
      estimated_purchase_prices: snap.estimatedPurchasePrices,
      foreign_currency_purchases: t.foreign_currency_purchases,
    },
    excluded: {
      without_market_price_cost: Number(t.cost_without_market_price),
      without_purchase_price_value: Number(t.market_value_without_purchase_price),
    },
    sections: {
      sets: { purchase: Number(snap.sections.sets.purchase), value: Number(snap.sections.sets.value) },
      parts: { purchase: Number(snap.sections.parts.purchase), value: Number(snap.sections.parts.value) },
      figs: { purchase: Number(snap.sections.figs.purchase), value: Number(snap.sections.figs.value) },
    },
    price_range: basis.rows.length ? priceRange(basis.rows) : null,
    day_change: dayChange(daily.points),
    chart: chartOf(curve.points, curve.resolution, period, cards.cost_basis),
  };
}
