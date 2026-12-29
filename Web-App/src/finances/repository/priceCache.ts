import type { DbInterface } from '../../../db/database';
import { currentPrices, marketPriceSql } from '../readPort';
import type { PriceService } from '../rows';
import type { Tables } from '../../../db/rows';

const PRICE_CACHE_COLS = 'set_number, condition, min_price, avg_price, max_price, qty_avg_price, fetched_at';

/** NUMERIC arrives as a number (db/database.ts). */
export interface CachedSetPriceRow {
  set_number: string;
  condition: string;
  min_price: number | null;
  avg_price: number | null;
  max_price: number | null;
  qty_avg_price: number | null;
  fetched_at: Date | null;
}
/** NUMERIC arrives as a number (db/database.ts). */
export interface CachedPriceRow {
  avg_price: number | null;
  qty_avg_price: number | null;
  condition: string;
  fetched_at: Date | null;
}

export async function deleteAllSetPrices(db: DbInterface): Promise<void> {
  await db.run('DELETE FROM price_cache WHERE source = price_source()');
}

export function setPriceFresh(
  db: DbInterface,
  setNumber: string,
  condition: string,
  currency: string,
  ttlHours: number,
) {
  return db.get<CachedSetPriceRow>(
    `SELECT ${PRICE_CACHE_COLS} FROM ${currentPrices('price_cache')} c
      WHERE set_number = $1 AND condition = $2 AND currency_code = $3
        AND fetched_at > NOW() - make_interval(hours => $4)`,
    [setNumber, condition, currency, ttlHours],
  );
}

/** Every row, however old: an aged price still counts until the refetch replaces it. */
export function setPricesLatest(db: DbInterface, setNumbers: string[], currency: string) {
  return db.all<CachedSetPriceRow>(
    `SELECT ${PRICE_CACHE_COLS} FROM ${currentPrices('price_cache')} c WHERE set_number = ANY($1) AND currency_code = $2`,
    [setNumbers, currency],
  );
}

export interface SetPrice {
  min: number;
  avg: number;
  max: number;
  qavg: number;
  qty: number;
}

/** Also an answer without a price: it holds back the next fetch. */
export function rememberSetPrice(
  db: DbInterface,
  setNumber: string,
  condition: string,
  currency: string,
  p: SetPrice,
  service: PriceService,
) {
  return db.run(
    `INSERT INTO price_cache (set_number,condition,currency_code,min_price,avg_price,max_price,qty_avg_price,total_quantity,source,fetched_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()) ON CONFLICT (set_number,condition,currency_code,source) DO UPDATE SET min_price=$4,avg_price=$5,max_price=$6,qty_avg_price=$7,total_quantity=$8,fetched_at=NOW()`,
    [setNumber, condition, currency, p.min, p.avg, p.max, p.qavg, p.qty, service],
  );
}

export function rememberSetHistory(
  db: DbInterface,
  setNumber: string,
  condition: string,
  currency: string,
  p: SetPrice,
  service: PriceService,
) {
  return db.run(
    'INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING',
    [setNumber, condition, currency, p.avg, p.qavg, p.min, p.max, service],
  );
}

/** Like setPricesLatest: no age filter, the TTL only schedules the refetch. */
export function partsPricesLatest(db: DbInterface, numbers: string[], colors: number[], currency: string) {
  return db.all<CachedPriceRow & { part_number: string; color_id: number }>(
    `SELECT c.part_number, c.color_id, c.condition, c.avg_price, c.qty_avg_price, c.fetched_at
       FROM ${currentPrices('part_price_cache')} c
       JOIN unnest($1::text[], $2::int[]) AS k(nr, color)
         ON c.part_number = k.nr AND c.color_id = k.color
      WHERE c.currency_code = $3`,
    [numbers, colors, currency],
  );
}

/** Only real ones, no estimated ones; no age filter (setPricesLatest). */
export function minifigsPricesLatest(db: DbInterface, minifigs: string[], currency: string) {
  return db.all<CachedPriceRow & { fig_number: string }>(
    `SELECT fig_number, condition, avg_price, qty_avg_price, fetched_at FROM ${currentPrices('minifig_price_cache')} c
      WHERE fig_number = ANY($1) AND currency_code = $2 AND NOT estimated`,
    [minifigs, currency],
  );
}

export function partPriceFresh(
  db: DbInterface,
  blPartNumber: string,
  blColorId: number,
  condition: string,
  currency: string,
  ttlHours: number,
) {
  return db.get<CachedPriceRow>(
    `SELECT avg_price, qty_avg_price, fetched_at FROM ${currentPrices('part_price_cache')} c WHERE part_number=$1 AND color_id=$2 AND condition=$3 AND currency_code=$4 AND fetched_at > NOW() - make_interval(hours => $5)`,
    [blPartNumber, blColorId, condition, currency, ttlHours],
  );
}

export function minifigPriceFresh(
  db: DbInterface,
  figNumber: string,
  condition: string,
  currency: string,
  ttlHours: number,
) {
  return db.get<CachedPriceRow>(
    `SELECT avg_price, qty_avg_price, fetched_at FROM ${currentPrices('minifig_price_cache')} c WHERE fig_number=$1 AND condition=$2 AND currency_code=$3 AND NOT estimated AND fetched_at > NOW() - make_interval(hours => $4)`,
    [figNumber, condition, currency, ttlHours],
  );
}

export function rememberPartPrice(
  db: DbInterface,
  blPartNumber: string,
  blColorId: number,
  condition: string,
  currency: string,
  avg: number,
  qavg: number,
  service: PriceService,
) {
  return db.run(
    `INSERT INTO part_price_cache (part_number, color_id, condition, currency_code, avg_price, qty_avg_price, source, fetched_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,NOW()) ON CONFLICT (part_number,color_id,condition,currency_code,source)
        DO UPDATE SET avg_price=$5, qty_avg_price=$6, fetched_at=NOW()`,
    [blPartNumber, blColorId, condition, currency, avg, qavg, service],
  );
}

export function rememberPartHistory(
  db: DbInterface,
  blPartNumber: string,
  blColorId: number,
  condition: string,
  currency: string,
  avg: number,
  qavg: number,
  service: PriceService,
) {
  return db.run(
    `INSERT INTO part_price_history (part_number, color_id, condition, currency_code, avg_price, qty_avg_price, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [blPartNumber, blColorId, condition, currency, avg, qavg, service],
  );
}

/** A real price replaces an earlier estimate. */
export function rememberMinifigPrice(
  db: DbInterface,
  figNumber: string,
  condition: string,
  currency: string,
  avg: number,
  qavg: number,
  service: PriceService,
) {
  return db.run(
    `INSERT INTO minifig_price_cache (fig_number, condition, currency_code, avg_price, qty_avg_price, source)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (fig_number,condition,currency_code,source)
        DO UPDATE SET avg_price=$4, qty_avg_price=$5, fetched_at=NOW(), estimated=FALSE, coverage=NULL`,
    [figNumber, condition, currency, avg, qavg, service],
  );
}

export function rememberMinifigHistory(
  db: DbInterface,
  figNumber: string,
  condition: string,
  currency: string,
  avg: number,
  qavg: number,
  service: PriceService,
) {
  return db.run(
    `INSERT INTO minifig_price_history (fig_number, condition, currency_code, avg_price, qty_avg_price, source)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [figNumber, condition, currency, avg, qavg, service],
  );
}

/** The market price (marketPriceSql) is one of the price columns of price_cache. */
type MarketPrice = { market_price: NonNullable<Tables['price_cache']['avg_price']> };

/** The requested condition wins if it has a price. */
export function marketPriceFromCache(dbh: DbInterface, setNumber: string, currency: string, condition: string) {
  return dbh.get<MarketPrice>(
    `SELECT ${marketPriceSql()} AS market_price FROM ${currentPrices('price_cache')} c
     WHERE set_number=$1 AND currency_code=$2 AND condition IN ('N','U') AND ${marketPriceSql()} IS NOT NULL
     ORDER BY (condition = $3) DESC LIMIT 1`,
    [setNumber, currency, condition],
  );
}

/** Fallback if the cache is empty (CSV import without quota). */
export function marketPriceFromHistory(dbh: DbInterface, setNumber: string, currency: string, condition: string) {
  return dbh.get<MarketPrice>(
    `SELECT ${marketPriceSql()} AS market_price FROM ${currentPrices('price_history')} h
        WHERE set_number=$1 AND currency_code=$2 AND condition IN ('N','U') AND ${marketPriceSql()} IS NOT NULL
        ORDER BY (condition = $3) DESC, recorded_at DESC LIMIT 1`,
    [setNumber, currency, condition],
  );
}
