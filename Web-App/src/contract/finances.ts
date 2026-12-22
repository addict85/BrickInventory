import { z } from 'zod';
import {
  type Route,
  AccountName,
  time,
  whole,
  query,
  Q,
  outdated,
  PERCENT_TEXT,
  PAGE,
  PAGES_DETAIL,
  KEYSET,
  NEXT_CURSOR,
  CALLERS,
} from './base';
import { FigValuationItem, PartValuationItem, TILE_VALUES, ValuationAcquisition } from './shared';

export const ConditionValuation = z.looseObject({
  market_price: z.number().nullable(),
  purchase_price: z.number().nullable(),
  pnl_pct: PERCENT_TEXT,
  pnl_percent: z.number().nullable(),
});

export const DashboardStats = z.looseObject({
  currency: z.string(),
  default_condition: z.string(),
  user_default_condition: z.string().nullable(),
  total_sets: z.number().int(),
  total_quantity: z.number().int(),
  total_pieces: z.number().int(),
  total_instructions: z.number().int(),
  total_parts: z.number().int(),
  set_parts: z.number().int().optional(),
  manual_parts: z.number().int().optional(),
  total_minifigs: z.number().int(),
});

export const FigsValuationResponse = z.looseObject({
  converted_purchase_prices: z.number().int(),
  success: z.boolean(),
  ...PAGES_DETAIL,
  ...NEXT_CURSOR,
  currency: z.string(),
  figs: z.array(FigValuationItem),
  // compat: contract-outdated-fields
  total_value: outdated(z.string(), 'value_total'),
  value_total: z.number(),
  prices_pending: z.number().int(),
  foreign_currency_purchases: z.number().int(),
});

export const PartsValuationResponse = z.looseObject({
  converted_purchase_prices: z.number().int(),
  success: z.boolean(),
  ...PAGES_DETAIL,
  ...NEXT_CURSOR,
  currency: z.string(),
  parts: z.array(PartValuationItem),
  // compat: contract-outdated-fields
  total_value: outdated(z.string(), 'value_total'),
  value_total: z.number(),
  prices_pending: z.number().int(),
  foreign_currency_purchases: z.number().int(),
});

export const PnlTotals = z.looseObject({
  converted_purchase_prices: z.number().int(),
  pnl_current: z.string(),
  pnl_purchase: z.string(),
  purchase: z.string(),
  current: z.string(),
  pnl_pct: PERCENT_TEXT,
  pnl_percent: z.number().nullable(),
  foreign_currency_purchases: z.number().int(),
  sets_purchase: z.string(),
  parts_purchase: z.string(),
  figs_purchase: z.string(),
  grand_total: z.string(),
  positions: z.number().int().optional(),
  positions_valued: z.number().int().optional(),
  positions_without_market_price: z.number().int().optional(),
  positions_without_purchase_price: z.number().int().optional(),
  baseline_cost: z.string().optional(),
  baseline_market_value: z.string().optional(),
  baseline_pnl_amount: z.string().optional(),
  cost_without_market_price: z.string().optional(),
  market_value_without_purchase_price: z.string().optional(),
});

export const PnlSetRow = z.looseObject({
  added_at: time.nullable(),
  condition: z.string(),
  image_local: z.string().nullable(),
  image_url: z.string().nullable(),
  name: z.string().nullable(),
  pnl_abs: z.string().nullable(),
  purchase_price: z.number().nullable(),
  year: z.number().int().nullable(),
  set_number: z.string(),
  quantity: z.number().int(),
  current_price: z.number().nullable(),
  baseline_price: z.number().nullable(),
  pnl_pct: PERCENT_TEXT,
  // compat: contract-outdated-fields
  baseline_pnl_pct: outdated(z.string().nullable().optional(), 'baseline_pnl_percent'),
  pnl_amount: z.number().nullable(),
  pnl_percent: z.number().nullable(),
  baseline_pnl_percent: z.number().nullable(),
  ...TILE_VALUES,
});

export const PnlResponse = z.looseObject({
  success: z.boolean(),
  ...PAGES_DETAIL,
  ...NEXT_CURSOR,
  currency: z.string(),
  totals: PnlTotals,
  sets: z.array(PnlSetRow),
});

export const PriceByCondition = z.looseObject({
  N: ConditionValuation.nullable().optional(),
  U: ConditionValuation.nullable().optional(),
});

export const PriceChartPoint = z.looseObject({
  x: z.string(),
  y: z.number(),
});

export const PriceChartSeries = z.looseObject({
  name: z.string(),
  values: z.array(PriceChartPoint),
  firstRealIndex: z.number().int(),
});

export const PriceChartData = z.looseObject({
  values: z.array(PriceChartSeries),
  x: z.array(z.string()),
});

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

export const FinanceOverviewResponse = z.looseObject({
  success: z.boolean(),
  as_of: time,
  currency: z.string(),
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
  pieces: z.looseObject({ parts: z.array(PartValuationItem), figs: z.array(FigValuationItem) }).optional(),
});

/** A period change: only the chart, from the same basis as the last overview's cards. */
export const FinanceCurveResponse = z.looseObject({
  success: z.boolean(),
  as_of: time,
  currency: z.string(),
  chart: OverviewChart,
});

export const PriceHistoryPoint = z.looseObject({
  is_purchase_price: z.boolean().optional(),
  recorded_at: time,
  qty_avg_price: z.number().nullable(),
  avg_price: z.number().nullable(),
  min_price: z.number().nullable().optional(),
  max_price: z.number().nullable().optional(),
});

/** The cached price row of one condition, avg_price already the market price (avg, else qty_avg). */
export const PriceNow = z.looseObject({
  condition: z.string(),
  avg_price: z.number().nullable(),
  qty_avg_price: z.number().nullable(),
  min_price: z.number().nullable(),
  max_price: z.number().nullable(),
  fetched_at: time,
});

export const PriceHistoryResponse = z.looseObject({
  condition: z.string().nullable().optional(),
  current: z.looseObject({ N: PriceNow.nullable(), U: PriceNow.nullable() }).optional(),
  success: z.boolean(),
  /** Only for the set. */
  set_number: z.string().optional(),
  /** Only for the set: whether market prices (and so price alerts) can arrive at all. */
  bricklink_access: z.boolean().optional(),
  currency: z.string(),
  history_new: z.array(PriceHistoryPoint),
  history_used: z.array(PriceHistoryPoint),
  by_condition: PriceByCondition,
  chart: PriceChartData,
  pnl_pct: PERCENT_TEXT,
  pnl_percent: z.number().nullable().optional(),
  purchase_price: z.number().nullable().optional(),
});

export const SetPriceResponse = z.looseObject({
  from_cache: z.boolean().optional(),
  success: z.boolean(),
  set_number: z.string(),
  currency: z.string(),
  avg_price: z.number().nullable(),
  min_price: z.number().nullable(),
  max_price: z.number().nullable(),
  qty_avg_price: z.number().nullable(),
  /** Market price (avg_price, else qty_avg_price) minus the set's avg_purchase_price, in cents; null
   * without either. */
  pnl_amount: z.number().nullable(),
  no_price: z.boolean(),
  /** Why no price came (setPrice); then no_price is set. */
  error: z.string().optional(),
});

export const StatsResponse = z.looseObject({
  success: z.boolean(),
  stats: DashboardStats.nullable(),
});

export const Totals = z.looseObject({
  min: z.string(),
  avg: z.string(),
  max: z.string(),
  qty_avg: z.string(),
});

export const ValuationSet = z.looseObject({
  bl_unknown: z.boolean(),
  condition: z.string(),
  conditions: z.array(z.string()),
  error_code: z.string().nullable().optional(),
  pnl_pct: PERCENT_TEXT,
  user_id: z.number().int(),
  set_number: z.string(),
  added_at: time.nullable(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  quantity: z.number().int(),
  image_local: z.string().nullable(),
  image_url: z.string().nullable(),
  min_price: z.number().nullable(),
  avg_price: z.number().nullable(),
  max_price: z.number().nullable(),
  qty_avg_price: z.number().nullable(),
  total_qty_avg: z.string().nullable(),
  price_pending: z.boolean(),
  total_avg: z.string().nullable(),
  value_total: z.number(),
  pnl_percent: z.number().nullable(),
  purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
  from_cache: z.boolean(),
  is_fallback: z.boolean(),
  condition_used: z.string().nullable().optional(),
  no_price: z.boolean(),
  acquisitions: z.array(ValuationAcquisition),
  mixed: z.boolean(),
  /** Only in the household: every row is one account's inventory. */
  owners: z.array(AccountName).optional(),
  error: z.string().nullable().optional(),
});

export const ValuationResponse = z.looseObject({
  converted_purchase_prices: z.number().int(),
  guide_type: z.string(),
  ttl_hours: z.string(),
  success: z.boolean(),
  ...PAGES_DETAIL,
  ...NEXT_CURSOR,
  // compat: contract-outdated-fields
  total_value: outdated(z.string(), 'value_total'),
  value_total: z.number(),
  prices_pending: z.number().int(),
  currency: z.string(),
  condition: z.string(),
  cache_ttl_hours: z.number().int(),
  foreign_currency_purchases: z.number().int(),
  sets: z.array(ValuationSet),
  totals: Totals,
});

export const routes = {
  'GET /api/v2/sets/:setNumber/price': {
    access: 'login',
    clients: CALLERS.appOwnRead,
    response: SetPriceResponse,
    query: query({
      accounts: Q.accounts,
      currency: Q.text(8).meta({
        deprecated: true,
        description: 'not evaluated: the account currency applies',
      }),
    }),
  },
  'GET /api/v2/sets/:setNumber/price-history': {
    access: 'login',
    small: true,
    response: PriceHistoryResponse,
    query: query({ accounts: Q.accounts }),
  },
  'GET /api/v2/parts/:partNumber/:colorId/price-history': {
    access: 'login',
    small: true,
    response: PriceHistoryResponse,
    query: query({ accounts: Q.accounts }),
  },
  'GET /api/v2/minifigs/:figNumber/price-history': {
    access: 'login',
    small: true,
    response: PriceHistoryResponse,
    query: query({ accounts: Q.accounts }),
  },
  'GET /api/v2/finance/parts-valuation': {
    access: 'login',
    response: PartsValuationResponse,
    query: query({ accounts: Q.accounts, ...PAGE, ...KEYSET }),
  },
  'GET /api/v2/finance/minifigs-valuation': {
    access: 'login',
    response: FigsValuationResponse,
    query: query({ accounts: Q.accounts, ...PAGE, ...KEYSET }),
  },
  'GET /api/v2/finance/pnl': {
    access: 'login',
    clients: CALLERS.appOwnRead,
    response: PnlResponse,
    query: query({ accounts: Q.accounts, ...PAGE, ...KEYSET }),
  },
  'GET /api/v2/finance/valuation': {
    access: 'login',
    response: ValuationResponse,
    query: query({ accounts: Q.accounts, ...PAGE, ...KEYSET }),
  },
  'GET /api/v2/finance/overview': {
    access: 'login',
    small: true,
    response: FinanceOverviewResponse,
    query: query({ accounts: Q.accounts, period: Q.text(20), pieces: Q.toggle }),
  },
  'GET /api/v2/finance/curve': {
    access: 'login',
    clients: CALLERS.webFeature,
    small: true,
    response: FinanceCurveResponse,
    query: query({ accounts: Q.accounts, period: Q.text(20) }),
  },
  'GET /api/v2/stats': { access: 'login', response: StatsResponse, query: query({ accounts: Q.accounts }) },
} satisfies Record<string, Route>;
