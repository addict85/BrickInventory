import type { DbInterface } from '../../../db/database';
import { currentPrices, marketPriceSql } from '../readPort';

export function cachePricesForSets(db: DbInterface, values: (string[] | string | number)[], ttlClause: string) {
  return db.all<{ set_number: string; condition: string; market_price: number | null }>(
    `SELECT set_number, condition, ${marketPriceSql()} AS market_price
       FROM ${currentPrices('price_cache')} c
      WHERE set_number = ANY($1) AND condition IN ('N','U') AND currency_code = $2${ttlClause}`,
    values,
  );
}
