/** What services and repositories of the prices share; a leaf, so neither side imports the other. */

/** Where market prices come from (global setting `price_service`). */
export type PriceService = 'bricklink' | 'brickowl';

/** A service's answer for one item in one condition. */
export interface PriceLeader {
  min_price?: unknown;
  avg_price?: unknown;
  max_price?: unknown;
  qty_avg_price?: unknown;
  total_quantity?: unknown;
  /** BrickLink only: whether sales or offers answered. */
  guide_used?: string;
  guide_fallback?: boolean;
}
