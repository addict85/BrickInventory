/** The finances' published read port: the market price rule over their price tables, for the wanted
 * list above. */

/** The market price of a price row (alias `t`), the same rule as marketPriceFrom()
 * in src/catalog/bricklink/bricklinkPrices.ts: avg_price, otherwise qty_avg_price, 0 is no
 * price. NULL means "no price", so as a filter `… IS NOT NULL`. */
export function marketPriceSql(t = ''): string {
  const p = t ? `${t}.` : '';
  return `(CASE WHEN ${p}avg_price > 0 THEN ${p}avg_price WHEN ${p}qty_avg_price > 0 THEN ${p}qty_avg_price END)`;
}

/** The set price cache (src/finances): set_number, condition, currency_code, the prices, fetched_at. */
export const setPriceCache = () =>
  `(SELECT set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, fetched_at FROM price_cache)`;

/** The set price history (src/finances): set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at. */
export const setPriceHistory = () =>
  `(SELECT set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at FROM price_history)`;

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users; parts, minifigs and sets for the system web role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** price_alerts (src/finances). */
export const priceAlertsTable = () => 'price_alerts';

/** price_cache (src/finances). */
export const priceCacheTable = () => 'price_cache';

/** The stored valuation of one viewer and scope (src/finances/calculation/profitLoss.ts, setValuation()) as
 * alias `v`: tile_price, tile_pnl_pct, tile_source, tile_value_total per set. `owner` and `scope` are
 * placeholders. */
export function setValuationJoin(setNumber: string, owner: string, scope: string): string {
  return `LEFT JOIN set_valuation v ON v.user_id = ${owner} AND v.scope = ${scope} AND v.set_number = ${setNumber}`;
}
