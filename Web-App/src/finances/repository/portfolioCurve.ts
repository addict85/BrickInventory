import type { DbInterface } from '../../../db/database';
import { marketPriceSql } from '../../../db/moneySql';

/** Which price histories the curve reads: sets by number, parts by BrickLink number and
 * color, figures by number and whether the price is an estimate. */
export interface CurveKeys {
  sets: string[];
  partNumbers: string[];
  partColors: number[];
  figNumbers: string[];
  figEstimated: boolean[];
}

export interface HistoryBucket {
  kind: 'set' | 'part' | 'fig';
  number: string;
  color: number;
  estimated: boolean;
  condition: 'N' | 'U';
  bucket: string;
  first_day: string;
  last_day: string;
  price: number;
  first_price: number;
}

/** The last (and first) market price per item, condition and day or month, across the three
 * history tables. `days` null: the whole history. Postgres condenses, so the curve reads
 * one row per bucket instead of every recorded price. */
export function historyBuckets(
  db: DbInterface,
  currency: string,
  keys: CurveKeys,
  resolution: 'day' | 'month',
  days: number | null,
) {
  return db.all<HistoryBucket>(
    `WITH raw_prices AS (
       SELECT 'set'::text AS kind, h.set_number AS number, 0 AS color, FALSE AS estimated,
              h.condition, h.recorded_at, ${marketPriceSql('h')} AS price
         FROM price_history h
        WHERE h.set_number = ANY($2::text[]) AND h.currency_code = $1
       UNION ALL
       SELECT 'part', h.part_number, h.color_id, FALSE, h.condition, h.recorded_at, ${marketPriceSql('h')}
         FROM part_price_history h
         JOIN unnest($3::text[], $4::int[]) AS k(nr, color) ON h.part_number = k.nr AND h.color_id = k.color
        WHERE h.currency_code = $1
       UNION ALL
       SELECT 'fig', h.fig_number, 0, h.estimated, h.condition, h.recorded_at, ${marketPriceSql('h')}
         FROM minifig_price_history h
         JOIN unnest($5::text[], $6::bool[]) AS k(nr, est) ON h.fig_number = k.nr AND h.estimated = k.est
        WHERE h.currency_code = $1
     )
     SELECT kind, number, color, estimated, condition,
            to_char(recorded_at, $7) AS bucket,
            to_char(min(recorded_at), 'YYYY-MM-DD') AS first_day,
            to_char(max(recorded_at), 'YYYY-MM-DD') AS last_day,
            ((array_agg(price ORDER BY recorded_at DESC))[1])::float8 AS price,
            ((array_agg(price ORDER BY recorded_at ASC))[1])::float8 AS first_price
       FROM raw_prices
      WHERE price IS NOT NULL AND recorded_at IS NOT NULL AND condition IN ('N','U')
        AND ($8::int IS NULL OR recorded_at >= NOW() - make_interval(days => $8::int))
      GROUP BY 1, 2, 3, 4, 5, 6
      ORDER BY bucket`,
    [
      currency,
      keys.sets,
      keys.partNumbers,
      keys.partColors,
      keys.figNumbers,
      keys.figEstimated,
      resolution === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD',
      days,
    ],
  );
}
