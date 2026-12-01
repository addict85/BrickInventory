import type { DbInterface } from '../../../db/database';
import { marketPriceSql } from '../../../db/moneySql';

/** Once a day. @returns number of new points */
export async function writeDailyStatus(db: DbInterface): Promise<number> {
  const r = await db.run(`
    INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, recorded_at)
    SELECT set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, NOW()
    FROM price_cache
    WHERE ${marketPriceSql()} IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM price_history ph
        WHERE ph.set_number = price_cache.set_number
          AND ph.condition = price_cache.condition
          AND ph.currency_code = price_cache.currency_code
          AND ph.recorded_at::date = CURRENT_DATE
      ) ON CONFLICT DO NOTHING`);
  return r.changes ?? 0;
}

export async function setsWithAlarm(db: DbInterface): Promise<string[]> {
  const rows = await db.all<{ set_number: string }>('SELECT DISTINCT set_number FROM price_alerts');
  return rows.map(r => String(r.set_number));
}
