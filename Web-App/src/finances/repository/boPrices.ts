import type { DbInterface } from '../../../db/database';

/** Brick Owl's daily price file as it stands in bo_prices: in pounds, one row per BOID and condition. */
interface BoPrice {
  boid: string;
  condition: string;
  avg: number;
  qavg: number;
  min: number;
  max: number;
  quantity: number;
}

/** A block of the file. Two rows for one item would stop the whole statement, so the first one counts. */
export async function writeBoPrices(db: DbInterface, file: string, at: Date, rows: BoPrice[]): Promise<void> {
  await db.run(
    `INSERT INTO bo_prices (boid, condition, file, avg_price, qty_avg_price, min_price, max_price, total_quantity, loaded_at)
     SELECT DISTINCT ON (x.boid, x.condition) x.boid, x.condition, $1, x.avg, x.qavg, x.min, x.max, x.qty, $2
       FROM unnest($3::text[], $4::text[], $5::numeric[], $6::numeric[], $7::numeric[], $8::numeric[], $9::int[])
            AS x(boid, condition, avg, qavg, min, max, qty)
     ON CONFLICT (boid, condition) DO UPDATE
        SET file = EXCLUDED.file, avg_price = EXCLUDED.avg_price, qty_avg_price = EXCLUDED.qty_avg_price,
            min_price = EXCLUDED.min_price, max_price = EXCLUDED.max_price,
            total_quantity = EXCLUDED.total_quantity, loaded_at = EXCLUDED.loaded_at`,
    [
      file,
      at,
      rows.map(r => r.boid),
      rows.map(r => r.condition),
      rows.map(r => r.avg),
      rows.map(r => r.qavg),
      rows.map(r => r.min),
      rows.map(r => r.max),
      rows.map(r => r.quantity),
    ],
  );
}

/** What the complete newer file no longer lists has no price any more. */
export async function dropOlderBoPrices(db: DbInterface, file: string, at: Date): Promise<void> {
  await db.run('DELETE FROM bo_prices WHERE file = $1 AND loaded_at < $2', [file, at]);
}

/** An item's price in the asked currency at today's rate; NULL amounts mean that rate is missing. */
export function boPriceIn(db: DbInterface, boid: string, condition: string, currency: string) {
  return db.get<{
    avg_price: number | null;
    qty_avg_price: number | null;
    min_price: number | null;
    max_price: number | null;
    total_quantity: number;
  }>(
    `SELECT in_currency(avg_price, 'GBP', $3, CURRENT_DATE) AS avg_price,
            in_currency(qty_avg_price, 'GBP', $3, CURRENT_DATE) AS qty_avg_price,
            in_currency(min_price, 'GBP', $3, CURRENT_DATE) AS min_price,
            in_currency(max_price, 'GBP', $3, CURRENT_DATE) AS max_price, total_quantity
       FROM bo_prices WHERE boid = $1 AND condition = $2`,
    [boid, condition, currency],
  );
}
