// The schemas of price alerts on sets.
import { z } from 'zod';
import { time } from './base';

export const PriceAlert = z.looseObject({
  set_number: z.string(),
  condition: z.string(),
  direction: z.string(),
  threshold: z.number(),
  currency_code: z.string(),
  triggered: z.boolean(),
  last_triggered_at: time.nullable(),
  last_price: z.number().nullable(),
  name: z.string().nullable().optional(),
  image_local: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
  set_img_url: z.string().nullable().optional(),
  owns: z.boolean(),
});

export const PendingAlertsResponse = z.looseObject({
  success: z.boolean(),
  alerts: z.array(PriceAlert),
  now: time.nullable(),
});

export const PriceAlertResponse = z.looseObject({
  success: z.boolean(),
  alert: PriceAlert.nullable().optional(),
  removed: z.number().int().optional(),
});

export const PriceAlertsResponse = z.looseObject({
  success: z.boolean(),
  alerts: z.array(PriceAlert),
  /** Only in the overview: whether market prices (and so alerts) can arrive at all. */
  bricklink_access: z.boolean().optional(),
});
