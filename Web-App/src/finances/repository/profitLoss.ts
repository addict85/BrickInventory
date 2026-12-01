import type { DbInterface } from '../../../db/database';

/** No age filter: a price counts until a newer one replaces it (setPricesLatest). */
export function latestMarketPrices(db: DbInterface, setNumbers: string[], currency: string) {
  return db.all<{
    set_number: string;
    condition: string;
    avg_price: number | null;
    qty_avg_price: number | null;
    min_price: number | null;
    max_price: number | null;
    fetched_at: Date | null;
  }>(
    `SELECT set_number, condition, avg_price, qty_avg_price, min_price, max_price, fetched_at FROM price_cache
         WHERE set_number = ANY($1) AND condition IN ('U','N') AND currency_code=$2`,
    [setNumbers, currency],
  );
}

export function lastMarketPricesFromHistory(db: DbInterface, setNumbers: string[], currency: string) {
  return db.all<{ set_number: string; condition: string; avg_price: number | null; qty_avg_price: number | null }>(
    `SELECT DISTINCT ON (set_number, condition) set_number, condition, avg_price, qty_avg_price
         FROM price_history
         WHERE set_number = ANY($1) AND currency_code=$2 AND condition IN ('U','N')
         ORDER BY set_number, condition, recorded_at ASC`,
    [setNumbers, currency],
  );
}
