import type { Viewer } from '../household';
import type { Scope } from './calculation/prices';
import { profitLossSnapshot, valuationVersion, type Position } from './calculation/profitLoss';
import { valueCurve, type Period } from './portfolio/curve';
import { niceTicks, timeFraction, timeTicks } from './portfolio/axes';
import { inTenThousandths, toCents } from '../contract/money';
import { activePriceService, otherPriceService } from './priceService';
import type { FinancesContext } from './context';
import { Cache } from '../infra/cache';
import { DEFAULT_CURRENCY } from '../contract/currencies';
import { FinanceFigRow, FinancePartRow } from '../contract/financesOverview';
import { z } from 'zod';

const money = (v: number) => toCents(inTenThousandths(v) ?? 0);
const sum = (ps: Position[], unit: (p: Position) => number) =>
  toCents(ps.reduce((total, p) => total + (inTenThousandths(unit(p)) ?? 0) * (p.quantity || 1), 0));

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

/** `row` with the fields of `schema` only: a required one always, an optional one where it has a value. */
function picker<S extends z.ZodObject>(schema: S) {
  const fields = Object.entries(schema.shape).map(([name, f]) => ({ name, optional: f instanceof z.ZodOptional }));
  return (row: object): Record<string, unknown> => {
    const r = row as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const f of fields) if (!f.optional || r[f.name] != null) out[f.name] = r[f.name] ?? null;
    return out;
  };
}

/** The valued parts or figures as the web's finance table draws them. */
function tableRows<S extends typeof FinancePartRow | typeof FinanceFigRow>(schema: S, rows: object[]): z.output<S>[] {
  const row = picker(schema);
  const purchase = picker(schema.shape.acquisitions.element);
  return rows.map(r => {
    const out = row(r);
    out.acquisitions = ((r as { acquisitions?: object[] | null }).acquisitions ?? []).map(purchase);
    return out as z.output<S>;
  });
}
interface PieceRows {
  parts: z.output<typeof FinancePartRow>[];
  figs: z.output<typeof FinanceFigRow>[];
}

type Snapshot = Awaited<ReturnType<typeof profitLossSnapshot>>;

/** What a period change needs of a snapshot: the positions behind the curve and everything but the chart. */
interface CurveBasis {
  rows: Position[];
  view: Awaited<ReturnType<typeof snapshotView>>;
}

/** The basis of the last overview per viewer and scope, so a period change draws only the curve instead of
 * valuing every position again. The valuation counters are part of the key: once a set or a price moves,
 * the next period change values again. Ten minutes cover a visit of the tab. */
const curveBases = (k: FinancesContext) =>
  k.compartments.slot(
    'financeCurveBasis',
    () => new Cache<string, CurveBasis>(500, { ms: 600_000, now: () => k.clock.now() }),
  );
const basisKey = (viewerId: number, uids: number[], currency: string, version: string) =>
  `${viewerId}|${[...uids].sort((a, b) => a - b).join(',')}|${currency}|${version}`;

/** The basis of this viewer's last overview, if the valuation counters have not moved since. */
async function lastBasis(k: FinancesContext, viewerId: number, idsChoice: Viewer | Scope) {
  const uids = await k.household.scopeFrom(idsChoice);
  const currency = await k.settings.userValue(viewerId, 'currency', DEFAULT_CURRENCY);
  return curveBases(k).get(basisKey(viewerId, uids, currency, await valuationVersion(k, viewerId, uids, currency)));
}

/** Everything of the overview but its chart; `daily` is the curve the day change comes from. */
function snapshotView(snap: Snapshot, basis: ReturnType<typeof basisOf>, daily: { date: string; value: number }[]) {
  const t = snap.totals;
  const oldest = basis.rows
    .map(p => p.trace.pricedAt)
    .filter((d): d is Date => d != null)
    .reduce<Date | null>((a, d) => (!a || d < a ? d : a), null);
  return {
    currency: snap.currency,
    prices_oldest_at: oldest ? oldest.toISOString() : null,
    cards: cardsOf(basis, t),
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
    day_change: dayChange(daily),
  };
}

/** Whose prices the answer shows: the service in use, and the other one while the curve still holds its prices. */
async function servicesOf(k: FinancesContext, mixed: boolean) {
  const service = await activePriceService(k);
  return { price_service: service, older_price_service: mixed ? otherPriceService(service) : undefined };
}

/** ONE snapshot per request: cards, counts, price range and chart from the same calculation,
 * so the chart's last point is the market value of the cards and both apps show one picture.
 * `pieces` adds the valued parts and figures the snapshot computed anyway (the web's finance table);
 * `reuseBasis` (a period change) draws the chart from the viewer's last snapshot when it is still current. */
export async function financeOverview(
  k: FinancesContext,
  viewerId: number,
  idsChoice: Viewer | Scope,
  period: Period,
  options: { pieces?: boolean; reuseBasis?: boolean } = {},
) {
  const last = options.reuseBasis && !options.pieces ? await lastBasis(k, viewerId, idsChoice) : undefined;
  if (last) {
    const { cards, currency } = last.view;
    const curve = await valueCurve(k, currency, last.rows, period, cards.market_value);
    return {
      as_of: new Date(k.clock.now()).toISOString(),
      ...(await servicesOf(k, curve.mixed)),
      ...last.view,
      chart: chartOf(curve.points, curve.resolution, period, cards.cost_basis),
      pieces: undefined as PieceRows | undefined,
    };
  }
  const snap = await profitLossSnapshot(k, viewerId, idsChoice);
  const basis = basisOf(snap.positions);
  const marketValue = cardsOf(basis, snap.totals).market_value;
  const curve = await valueCurve(k, snap.currency, basis.rows, period, marketValue);
  const view = snapshotView(snap, basis, curve.daily);
  curveBases(k).set(basisKey(viewerId, snap.uids, snap.currency, snap.version), { rows: basis.rows, view });
  return {
    as_of: new Date(k.clock.now()).toISOString(),
    ...(await servicesOf(k, curve.mixed)),
    ...view,
    chart: chartOf(curve.points, curve.resolution, period, view.cards.cost_basis),
    pieces: options.pieces
      ? { parts: tableRows(FinancePartRow, snap.pieces.parts), figs: tableRows(FinanceFigRow, snap.pieces.figs) }
      : undefined,
  };
}
