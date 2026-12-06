/** SQL building blocks for purchase prices in the display currency, for the finance read model over the
 * inventory's acquisitions. */

/** The purchase price in the display currency `w` (SQL parameter), a foreign currency
 * at the rate of the purchase day or before (0077). Without a rate NULL: the price then
 * counts as "foreign currency, not included". */
export function purchasePriceIn(column: string, w: string): string {
  return `in_currency(${column}, currency, ${w}, COALESCE(day, (created_at AT TIME ZONE 'UTC')::date))`;
}

/** The three columns of every acquisition query of the valuation: price, foreign, converted. */
export function purchasePriceColumns(column: string, w: string): string {
  const k = purchasePriceIn(column, w);
  return `${k} AS ${column},
            (currency <> ${w} AND ${column} IS NOT NULL AND ${k} IS NULL) AS purchase_price_foreign,
            CASE WHEN currency <> ${w} AND ${k} IS NULL THEN ${column} END AS original_purchase_price,
            (currency <> ${w} AND ${k} IS NOT NULL) AS purchase_price_converted`;
}

/** Quantity-weighted average over the rows in which `k` has a price. */
export const averageOver = (k: string) =>
  `SUM(${k} * quantity) FILTER (WHERE ${k} IS NOT NULL)::numeric / NULLIF(SUM(quantity) FILTER (WHERE ${k} IS NOT NULL), 0)`;
