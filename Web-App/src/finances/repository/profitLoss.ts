import type { DbInterface } from '../../../db/database';
import { setMasterJoin, SET } from '../../../db/catalogView';
import type { FinancesReadContract } from '../readContract';

/** One row per set across all accounts: the calculation merges the purchases per
 * set number; two accounts with the same set would otherwise count twice. */
export function setsWithEntries(db: DbInterface, l: FinancesReadContract, uids: number[], only?: string[]) {
  return db.all<{
    set_number: string;
    name: string | null;
    year: number | null;
    quantity: number;
    image_local: string | null;
    image_url: string | null;
    added_at: Date;
    acq_count: number;
    used_count: number;
  }>(
    `SELECT s.set_number, ${SET.name} AS name, ${SET.year} AS year,
            -- Menge aus den Erfassungen (Gruppierung a unten), kein zweiter JOIN.
            COALESCE(SUM(a.total_qty), 0)::int AS quantity,
            c.image_local, c.image_url, MIN(s.added_at) AS added_at,
            -- effectiveCondition() leitet den Zustand aus diesen Zählern ab.
            COALESCE(SUM(a.acq_count), 0)::int  AS acq_count,
            COALESCE(SUM(a.used_count), 0)::int AS used_count
     -- Name und Jahr aus rb_sets, die Bilder aus set_catalog (0105).
     FROM ${l.setHoldings('= ANY($1)')} s
     LEFT JOIN set_catalog c ON c.set_number = s.set_number
     ${setMasterJoin('s.set_number')}
     LEFT JOIN (
       SELECT user_id, set_number,
              SUM(quantity) AS total_qty,
              COUNT(*)                                AS acq_count,
              COUNT(*) FILTER (WHERE condition = 'U')  AS used_count
       FROM ${l.setAcquisitions('= ANY($1)')} e GROUP BY user_id, set_number
     ) a ON a.user_id = s.user_id AND a.set_number = s.set_number
     WHERE s.user_id = ANY($1) AND ($2::text[] IS NULL OR s.set_number = ANY($2))
     GROUP BY s.set_number, rs.name, rs.year, c.image_local, c.image_url`,
    [uids, only ?? null],
  );
}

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
