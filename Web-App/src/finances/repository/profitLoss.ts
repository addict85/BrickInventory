import type { DbInterface } from '../../../db/database';
import { currentPrices } from '../readPort';

/** Per set and condition the price now (`now`, price_cache: no age filter, a price counts until a newer one
 * replaces it) and the first recorded one (`first`, price_history), in one round trip. The first one is a step into the unique
 * index per UTC day; reading the whole history for it would grow with every day the installation runs. */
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
       FROM ${currentPrices('price_cache')} c
      WHERE set_number = ANY($1) AND condition IN ('U','N') AND currency_code = $2
     UNION ALL
     SELECT 'first', k.nr, c.condition, h.avg_price, h.qty_avg_price, NULL, NULL, NULL
       FROM (SELECT DISTINCT nr FROM unnest($1::text[]) AS n(nr)) k
      CROSS JOIN (VALUES ('U'), ('N')) AS c(condition)
      CROSS JOIN LATERAL (
        SELECT avg_price, qty_avg_price FROM ${currentPrices('price_history')} p
         WHERE set_number = k.nr AND condition = c.condition AND currency_code = $2
         ORDER BY (recorded_at AT TIME ZONE 'UTC')::date LIMIT 1) h`,
    [setNumbers, currency],
  );
}
