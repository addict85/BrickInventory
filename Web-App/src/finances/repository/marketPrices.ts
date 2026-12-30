import type { DbInterface } from '../../../db/database';
import { currentPrices, marketPriceSql } from '../readPort';
import type { PriceService } from '../rows';

export type State = 'N' | 'U';
type PriceRow = { avg_price: number | null; qty_avg_price: number | null; condition: State };

/** Only real prices above zero. */
export function setPriceFromCache(db: DbInterface, setNumber: string, condition: string, currency: string) {
  return db.get<{ market_price: number }>(
    `SELECT ${marketPriceSql()} AS market_price FROM ${currentPrices('price_cache')} c
       WHERE set_number=$1 AND condition IN ('N','U') AND currency_code=$3 AND ${marketPriceSql()} IS NOT NULL
       ORDER BY (condition = $2) DESC LIMIT 1`,
    [setNumber, condition, currency],
  );
}

export function minifigsPricesFromCache(db: DbInterface, numbers: string[], currency: string, ttlHours: number) {
  return db.all<PriceRow & { fig_number: string }>(
    `SELECT fig_number, condition, avg_price, qty_avg_price FROM ${currentPrices('minifig_price_cache')} c
      WHERE fig_number = ANY($1) AND currency_code = $2
        AND fetched_at > NOW() - make_interval(hours => $3)`,
    [numbers, currency, ttlHours],
  );
}

export function partsPricesFromCache(db: DbInterface, numbers: string[], currency: string, ttlHours: number) {
  return db.all<PriceRow & { part_number: string; color_id: number }>(
    `SELECT part_number, color_id, condition, avg_price, qty_avg_price FROM ${currentPrices('part_price_cache')} c
      WHERE part_number = ANY($1) AND currency_code = $2
        AND fetched_at > NOW() - make_interval(hours => $3)`,
    [numbers, currency, ttlHours],
  );
}

/** Like estimatedMinifigsPrice for many figures in one query; key `fig_number|condition`.
 * No age filter: an estimate counts until the job writes a newer one (setPricesLatest). */
export async function estimatedMinifigsPrices(db: DbInterface, minifigs: string[], currency: string) {
  const from = new Map<string, { price: number; coverage: number | null; fetched_at: Date | null }>();
  if (!minifigs.length) return from;
  const rows = await db.all<{
    fig_number: string;
    condition: string;
    market_price: number;
    coverage: number | null;
    fetched_at: Date | null;
  }>(
    `SELECT fig_number, condition, ${marketPriceSql()} AS market_price, coverage, fetched_at FROM ${currentPrices('minifig_price_cache')} c
      WHERE fig_number = ANY($1) AND currency_code = $2 AND estimated AND ${marketPriceSql()} IS NOT NULL`,
    [[...new Set(minifigs)], currency],
  );
  for (const row of rows)
    from.set(`${row.fig_number}|${row.condition}`, {
      price: row.market_price,
      coverage: row.coverage,
      fetched_at: row.fetched_at,
    });
  return from;
}

export function estimatedMinifigsPrice(
  db: DbInterface,
  figNumber: string,
  condition: string,
  currency: string,
  ttlHours: number,
) {
  return db.get<{ market_price: number | null; coverage: number | null }>(
    `SELECT ${marketPriceSql()} AS market_price, coverage FROM ${currentPrices('minifig_price_cache')} c
        WHERE fig_number = $1 AND condition = $2 AND currency_code = $3 AND estimated
          AND fetched_at > NOW() - make_interval(hours => $4)`,
    [figNumber, condition, currency, ttlHours],
  );
}

export function rememberEstimatedMinifigsPrice(
  db: DbInterface,
  figNumber: string,
  condition: string,
  currency: string,
  price: number,
  coverage: number,
  service: PriceService,
) {
  return db.run(
    `INSERT INTO minifig_price_cache (fig_number, condition, currency_code, avg_price, qty_avg_price, estimated, coverage, source)
       VALUES ($1,$2,$3,$4,$4,TRUE,$5,$6) ON CONFLICT (fig_number,condition,currency_code,source)
       DO UPDATE SET avg_price=$4, qty_avg_price=$4, fetched_at=NOW(), estimated=TRUE, coverage=$5`,
    [figNumber, condition, currency, price, coverage, service],
  );
}

export function rememberEstimatedMinifigsHistory(
  db: DbInterface,
  figNumber: string,
  condition: string,
  currency: string,
  price: number,
  coverage: number,
  service: PriceService,
) {
  return db.run(
    `INSERT INTO minifig_price_history (fig_number, condition, currency_code, avg_price, qty_avg_price, estimated, coverage, source)
       VALUES ($1,$2,$3,$4,$4,TRUE,$5,$6) ON CONFLICT DO NOTHING`,
    [figNumber, condition, currency, price, coverage, service],
  );
}
