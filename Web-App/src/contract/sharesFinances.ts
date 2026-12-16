/** The guest's finances: the owner's value tables and overview, market figures always, purchase figures
 * only where the owner shows purchase prices. Re-exported by shares.ts, whose area names them. */
import { z } from 'zod';
import { time, whole, PAGES_DETAIL } from './base';
import { FinanceOverviewResponse, OverviewCards, OverviewExcluded, OverviewSection } from './finances';

/** A purchase row of the finances; only sent where the owner shows purchase prices. */
export const GuestValuationAcquisition = z.looseObject({
  condition: z.string(),
  quantity: whole,
  created_at: time.nullable(),
  purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
  avg_price: z.number().nullable(),
  value_total: z.number().nullable(),
  pnl_percent: z.number().nullable(),
  price_estimated: z.boolean(),
});
/** What every valued row of the finances carries: market figures always, purchase figures only with
 * purchase prices (else null, and no purchase rows). */
const GUEST_VALUED = {
  quantity: whole,
  condition: z.string().nullable(),
  conditions: z.array(z.string()),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  avg_price: z.number().nullable(),
  value_total: z.number().nullable(),
  purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
  pnl_percent: z.number().nullable(),
  acquisitions: z.array(GuestValuationAcquisition),
};
export const GuestValuationSet = z.looseObject({
  ...GUEST_VALUED,
  set_number: z.string(),
  name: z.string().nullable(),
  year: whole.nullable(),
  added_at: time.nullable(),
  min_price: z.number().nullable(),
  max_price: z.number().nullable(),
  qty_avg_price: z.number().nullable(),
  no_price: z.boolean(),
  bl_unknown: z.boolean(),
  price_pending: z.boolean(),
  error: z.string().nullable(),
  error_code: z.string().nullable(),
});
export const GuestValuationPart = z.looseObject({
  ...GUEST_VALUED,
  part_number: z.string(),
  bl_part_number: z.string().nullable(),
  part_name: z.string().nullable(),
  color_id: whole,
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
});
export const GuestValuationMinifig = z.looseObject({
  ...GUEST_VALUED,
  fig_number: z.string(),
  bl_fig_number: z.string().nullable(),
  fig_name: z.string().nullable(),
  estimated_from_parts: z.boolean().nullable(),
  coverage: z.number().nullable(),
});
const GUEST_VALUATION = { success: z.literal(true), ...PAGES_DETAIL, currency: z.string(), value_total: z.number() };
export const GuestValuationSetsResponse = z.looseObject({ ...GUEST_VALUATION, sets: z.array(GuestValuationSet) });
export const GuestValuationPartsResponse = z.looseObject({ ...GUEST_VALUATION, parts: z.array(GuestValuationPart) });
export const GuestValuationMinifigsResponse = z.looseObject({
  ...GUEST_VALUATION,
  figs: z.array(GuestValuationMinifig),
});
/** The owner's overview; what the purchase prices make (cost basis, gain, sums paid, the purchase line)
 * is null unless the owner shows them. */
export const GuestFinanceOverviewResponse = FinanceOverviewResponse.extend({
  success: z.literal(true),
  cards: OverviewCards.extend({ total_paid: z.number().nullable() }),
  excluded: OverviewExcluded.extend({ without_market_price_cost: z.number().nullable() }),
  sections: z.looseObject({
    sets: OverviewSection.extend({ purchase: z.number().nullable() }),
    parts: OverviewSection.extend({ purchase: z.number().nullable() }),
    figs: OverviewSection.extend({ purchase: z.number().nullable() }),
  }),
});
