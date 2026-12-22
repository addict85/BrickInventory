// What every guest view shares: allowed sort orders, and values as a guest may see them.

import { DEFAULT_CURRENCY } from '../../contract/currencies';
import type { SharesContext } from '../context';
import type { Guest } from '../guest';

/** By price orders by the purchase price, by purchase date by the purchases: only with purchase prices. */
export const GUEST_SORTS = new Set([
  'added_desc',
  'added_asc',
  'name_asc',
  'name_desc',
  'num_asc',
  'num_desc',
  'year_desc',
  'year_asc',
  'qty_desc',
  'qty_asc',
]);

export const PRICE_SORTS = new Set([
  'price_desc',
  'price_asc',
  'purchase_desc',
  'purchase_asc',
  'purchase_total_desc',
  'purchase_total_asc',
  'value_desc',
  'value_asc',
  'pnl_desc',
  'pnl_asc',
]);

export const image = (r: { image_local?: string | null; image_url?: string | null }) =>
  r.image_local || r.image_url || null;

/** The services hand rows on untyped; NUMERIC arrives as number (db/database.ts), so anything else
 * is no amount for a guest rather than text to parse. */
export const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** A point in time as the owner's answers send it (JSON of a Date, ISO 8601): String(Date) is no format the
 * app parses, and its date would then be missing. */
export const isoTime = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : text(v));

/** Only where the owner shows purchase prices; null otherwise. */
export const ifPrices = <T>(g: Guest, v: T): T | null => (g.showPurchasePrices ? v : null);

export const ownerCurrency = (k: SharesContext, g: Guest) =>
  k.settings.userValue(g.owner, 'currency', DEFAULT_CURRENCY).then(String);
