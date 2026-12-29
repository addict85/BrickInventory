import type { DbInterface } from '../../../db/database';
import { currentPrices, marketPriceSql } from '../readPort';

/** Once a day, for the service in use: an aged price of the other one is not today's price. @returns number of new points */
export async function writeDailyStatus(db: DbInterface): Promise<number> {
  const r = await db.run(`
    INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, source, recorded_at)
    SELECT set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, source, NOW()
    FROM ${currentPrices('price_cache')} c
    WHERE ${marketPriceSql()} IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM price_history ph
        WHERE ph.set_number = c.set_number
          AND ph.condition = c.condition
          AND ph.currency_code = c.currency_code
          AND ph.source = c.source
          AND ph.recorded_at::date = CURRENT_DATE
      ) ON CONFLICT DO NOTHING`);
  return r.changes ?? 0;
}

export async function setsWithAlert(db: DbInterface): Promise<string[]> {
  const rows = await db.all<{ set_number: string }>('SELECT DISTINCT set_number FROM price_alerts');
  return rows.map(r => String(r.set_number));
}
