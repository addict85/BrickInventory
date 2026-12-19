import type { DbInterface } from '../../../db/database';

/** Per set and condition the price now (`now`, price_cache: no age filter, a price counts until a newer one
 * replaces it) and the first recorded one (`first`, price_history), in one round trip. */
export function marketPricesNowAndFirst(db: DbInterface, setNumbers: string[], currency: string) {
  return db.all<{
    source: 'now' | 'first';
    set_number: string;
    condition: string;
    avg_price: number | null;
    qty_avg_price: number | null;
    min_price: number | null;
    max_price: number | null;
    fetched_at: Date | null;
  }>(
    `SELECT 'now' AS source, set_number, condition, avg_price, qty_avg_price, min_price, max_price, fetched_at
       FROM price_cache
      WHERE set_number = ANY($1) AND condition IN ('U','N') AND currency_code = $2
     UNION ALL
     SELECT * FROM (
       SELECT DISTINCT ON (set_number, condition) 'first' AS source, set_number, condition, avg_price,
              qty_avg_price, NULL::numeric AS min_price, NULL::numeric AS max_price, NULL::timestamptz AS fetched_at
         FROM price_history
        WHERE set_number = ANY($1) AND currency_code = $2 AND condition IN ('U','N')
        ORDER BY set_number, condition, recorded_at ASC) first_prices`,
    [setNumbers, currency],
  );
}
