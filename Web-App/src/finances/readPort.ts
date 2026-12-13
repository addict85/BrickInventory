/** The finances' published read port: the market price rule over their price tables, for the wanted
 * list above. */

/** The market price of a price row (alias `t`), the same rule as marketPriceFrom()
 * in src/catalog/bricklinkPrices.ts: avg_price, otherwise qty_avg_price, 0 is no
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
