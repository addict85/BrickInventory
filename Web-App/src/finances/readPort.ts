/** The finances' published read port: the market price rule over their price tables, for the wanted
 * list above. */

/** The market price of a price row (alias `t`), the same rule as marketPriceFrom()
 * in src/catalog/bricklink/bricklinkPrices.ts: avg_price, otherwise qty_avg_price, 0 is no
 * price. NULL means "no price", so as a filter `… IS NOT NULL`. */
export function marketPriceSql(t = ''): string {
  const p = t ? `${t}.` : '';
  return `(CASE WHEN ${p}avg_price > 0 THEN ${p}avg_price WHEN ${p}qty_avg_price > 0 THEN ${p}qty_avg_price END)`;
}

/** Whether the row's price is the service's in use; asked once per statement, not once per row. */
export const FROM_CHOSEN = 'source = (SELECT price_source())';

/** The rows of a price table that belong to the price service in use (migration 0323). Every read of a price goes
 * through it: without it a set would show BrickLink's and Brick Owl's price side by side. Only a history over time
 * (priceHistory.ts, portfolioCurve.ts) reads both, so that it does not start anew with a switch. */
export const currentPrices = (table: PriceTable) => `(SELECT * FROM ${table} WHERE ${FROM_CHOSEN})`;
type PriceTable = 'price_cache' | 'part_price_cache' | 'minifig_price_cache' | 'price_history';

/** The set price cache (src/finances): set_number, condition, currency_code, the prices, fetched_at. */
export const setPriceCache = () =>
  `(SELECT set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, fetched_at FROM ${currentPrices('price_cache')} c)`;

/** The set price history (src/finances): set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at. */
export const setPriceHistory = () =>
  `(SELECT set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at FROM ${currentPrices('price_history')} h)`;

// Tables that statements of higher areas join, as the name only: a subquery with a column list would
// collide with column grants (users for the runtime role). Renaming or
// splitting such a table happens here, and the importers show who reads it; columns: db/rows.ts.

/** price_alerts (src/finances). */
export const priceAlertsTable = () => 'price_alerts';

/** price_cache (src/finances), only the service in use. */
export const priceCacheTable = () => currentPrices('price_cache');

/** The stored valuation of one viewer and scope (src/finances/calculation/profitLoss.ts, setValuation()) as
 * alias `v`: tile_price, tile_pnl_pct, tile_source, tile_value_total per set. `owner` and `scope` are
 * placeholders. */
export function setValuationJoin(setNumber: string, owner: string, scope: string): string {
  return `LEFT JOIN set_valuation v ON v.user_id = ${owner} AND v.scope = ${scope} AND v.set_number = ${setNumber}`;
}
