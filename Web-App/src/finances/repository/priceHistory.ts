import type { DbInterface } from '../../../db/database';
import { currentPrices, FROM_CHOSEN, marketPriceSql } from '../readPort';

/** Both services' prices: a switch does not start the history anew. On a day with both, the one in use counts. */
const NEWEST_PER_DAY = `ORDER BY to_char(recorded_at, 'YYYY-MM-DD') ASC, ${FROM_CHOSEN} DESC, recorded_at DESC`;

export function dailyPricesForSet(db: DbInterface, setNumber: string, currency: string, condition: string) {
  return db.all<{
    qty_avg_price: number | null;
    avg_price: number | null;
    min_price: number | null;
    max_price: number | null;
    recorded_at: string;
    chosen: boolean;
  }>(
    `SELECT DISTINCT ON (to_char(recorded_at, 'YYYY-MM-DD'))
            qty_avg_price, avg_price, min_price, max_price,
            to_char(recorded_at, 'YYYY-MM-DD') AS recorded_at, ${FROM_CHOSEN} AS chosen
       FROM price_history
      WHERE set_number = $1 AND currency_code = $2 AND condition = $3
      ${NEWEST_PER_DAY}`,
    [setNumber, currency, condition],
  );
}

export function cachePricesForSet(db: DbInterface, setNumber: string, currency: string) {
  return db.all<{
    condition: string;
    avg_price: number | null;
    qty_avg_price: number | null;
    min_price: number | null;
    max_price: number | null;
    fetched_at: Date;
  }>(
    `SELECT condition, avg_price, qty_avg_price, min_price, max_price, fetched_at
       FROM ${currentPrices('price_cache')} c
      WHERE set_number=$1 AND currency_code=$2 AND condition IN ('N','U') AND ${marketPriceSql()} IS NOT NULL`,
    [setNumber, currency],
  );
}

export function deleteOldHistory(db: DbInterface, days: string) {
  return db.run(
    `DELETE FROM price_history
      WHERE recorded_at < NOW() - ($1 || ' days')::interval`,
    [days],
  );
}

/** The kind chooses the tables here, not the caller: that way the repository states what it reads. */
const PRICE_TABLES = {
  part: { history: 'part_price_history', cache: 'part_price_cache' },
  fig: { history: 'minifig_price_history', cache: 'minifig_price_cache' },
} as const;

/** `keySql` is a fixed expression of the callers, not an input. */
export function manualSeries(
  db: DbInterface,
  kind: 'part' | 'fig',
  keySql: string,
  keyVals: unknown[],
  currency: string,
  cond: 'N' | 'U',
) {
  return db.all<{ avg_price: number | null; qty_avg_price: number | null; recorded_at: string; chosen: boolean }>(
    `SELECT DISTINCT ON (to_char(recorded_at, 'YYYY-MM-DD'))
            avg_price, qty_avg_price, to_char(recorded_at, 'YYYY-MM-DD') AS recorded_at, ${FROM_CHOSEN} AS chosen
       FROM ${PRICE_TABLES[kind].history}
      WHERE ${keySql} AND currency_code = $${keyVals.length + 1} AND condition = $${keyVals.length + 2}
      ${NEWEST_PER_DAY}`,
    [...keyVals, currency, cond],
  );
}

export function cachePricesAfterKey(
  db: DbInterface,
  kind: 'part' | 'fig',
  keySql: string,
  keyVals: unknown[],
  currency: string,
) {
  return db.all<{ condition: string; avg_price: number | null; qty_avg_price: number | null }>(
    `SELECT condition, avg_price, qty_avg_price FROM ${currentPrices(PRICE_TABLES[kind].cache)} c
      WHERE ${keySql} AND currency_code = $${keyVals.length + 1} AND ${marketPriceSql()} IS NOT NULL
      ORDER BY fetched_at DESC`,
    [...keyVals, currency],
  );
}
