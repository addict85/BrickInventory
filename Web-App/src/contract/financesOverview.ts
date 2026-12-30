// The schemas of the finance overview: cards, sections and the value curve.
import { z } from 'zod';
import { added, AccountName, time, whole } from './base';

const MONEY = z.number();

const FRACTION = z.number().min(0).max(1);

const CALENDAR_DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The four cards over one basis: cost basis + P/L is exactly the market value shown. */
export const OverviewCards = z.looseObject({
  cost_basis: MONEY.nullable(),
  market_value: MONEY,
  pnl_amount: MONEY.nullable(),
  pnl_percent: z.number().nullable(),
  total_paid: MONEY,
  total_market_value: MONEY,
  cost_partial: z.boolean(),
  value_partial: z.boolean(),
});

export const OverviewPositions = z.looseObject({
  total: whole,
  valued: whole,
  without_market_price: whole,
  without_purchase_price: whole,
  estimated_purchase_prices: whole,
  foreign_currency_purchases: whole,
});

export const OverviewExcluded = z.looseObject({
  without_market_price_cost: MONEY,
  without_purchase_price_value: MONEY,
});

export const OverviewSection = z.looseObject({ purchase: MONEY, value: MONEY });

export const OverviewSections = z.looseObject({
  sets: OverviewSection,
  parts: OverviewSection,
  figs: OverviewSection,
});

/** Over exactly the positions of the cards: `avg` is the market value. */
export const OverviewPriceRange = z.looseObject({ min: MONEY, avg: MONEY, max: MONEY });

export const OverviewChartPoint = z.looseObject({
  date: CALENDAR_DAY,
  value: MONEY,
  x_frac: FRACTION,
  y_frac: FRACTION,
});

export const OverviewXTick = z.looseObject({
  date: CALENDAR_DAY,
  x_frac: FRACTION,
  label_kind: z.enum(['day', 'month']),
});

export const OverviewYTick = z.looseObject({ value: MONEY, frac: FRACTION });

export const OverviewReferenceLine = z.looseObject({ value: MONEY, frac: FRACTION });

export const OverviewChange = z.looseObject({
  percent: z.number(),
  since: CALENDAR_DAY,
  from: MONEY,
  to: MONEY,
});

/** Today's market value against the last recorded day before it, whatever the chart's period. */
export const OverviewDayChange = z.looseObject({
  amount: MONEY,
  percent: z.number().nullable(),
  since: CALENDAR_DAY,
});

/** Placed by fractions of the drawing area (0 left/bottom, 1 right/top); the clients only draw. */
export const OverviewChart = z.looseObject({
  period: z.enum(['week', 'month', 'year', 'max']),
  resolution: z.enum(['day', 'month']),
  enough_history: z.boolean(),
  points: z.array(OverviewChartPoint),
  x_ticks: z.array(OverviewXTick),
  y_ticks: z.array(OverviewYTick),
  reference_line: OverviewReferenceLine.nullable(),
  change: OverviewChange.nullable(),
});

/** The rows of the web's finance table: only what it draws. The valuation lists repeat every price of a part
 * several times over; for 18,000 parts that was most of a 12 MB answer. */
const ROW_VALUES = {
  quantity: whole,
  purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
  avg_price: z.number().nullable(),
  value_total: z.number().nullable(),
  pnl_percent: z.number().nullable(),
};
const PIECE_ROW = {
  ...ROW_VALUES,
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  owners: z.array(AccountName).optional(),
  acquisitions: z.array(
    z.looseObject({
      ...ROW_VALUES,
      condition: z.string(),
      created_at: time.nullable(),
      price_estimated: z.boolean().optional(),
      original_purchase_total: z.number().optional(),
      purchase_currency: z.string().optional(),
    }),
  ),
};
export const FinancePartRow = z.looseObject({
  ...PIECE_ROW,
  part_number: z.string(),
  part_name: z.string().nullable(),
  color_id: whole,
  color_name: z.string().nullable(),
});
export const FinanceFigRow = z.looseObject({
  ...PIECE_ROW,
  fig_number: z.string(),
  fig_name: z.string().nullable(),
  estimated_from_parts: z.boolean().optional(),
  coverage: z.number().optional(),
});

export const FinanceOverviewResponse = z.looseObject({
  success: z.boolean(),
  as_of: time,
  currency: z.string(),
  /** Whose market prices these are; the clients name it with a link, as Brick Owl's terms ask. */
  ...added({ price_service: z.enum(['bricklink', 'brickowl']) }),
  /** The other service, while prices recorded before a switch are still in the history; named the same way. */
  older_price_service: z.enum(['bricklink', 'brickowl']).optional(),
  prices_oldest_at: time.nullable(),
  cards: OverviewCards,
  positions: OverviewPositions,
  excluded: OverviewExcluded,
  sections: OverviewSections,
  price_range: OverviewPriceRange.nullable(),
  day_change: OverviewDayChange.nullable(),
  chart: OverviewChart,
  /** Only with `pieces=1`: the valued manual parts and figures of the same snapshot, so the web's finance
   * table needs no second valuation of them. */
  pieces: z.looseObject({ parts: z.array(FinancePartRow), figs: z.array(FinanceFigRow) }).optional(),
});

/** A period change: only the chart, from the same basis as the last overview's cards. */
export const FinanceCurveResponse = z.looseObject({
  success: z.boolean(),
  as_of: time,
  currency: z.string(),
  chart: OverviewChart,
});
