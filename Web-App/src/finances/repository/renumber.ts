import type { DbInterface } from '../../../db/database';

/** Alerts that already exist at the target stay under the old number rather than overwrite a choice. */
export async function renumberAlerts(db: DbInterface, uid: number, from: string, to: string) {
  const moved = (
    await db.run(
      `UPDATE price_alerts o SET set_number = $3 WHERE o.user_id = $1 AND o.set_number = $2
          AND NOT EXISTS (SELECT 1 FROM price_alerts n WHERE n.user_id = $1 AND n.set_number = $3 AND n.condition = o.condition)`,
      [uid, from, to],
    )
  ).changes;
  const kept = (await db.all('SELECT 1 FROM price_alerts WHERE user_id = $1 AND set_number = $2', [uid, from])).length;
  return { moved, kept };
}

/** Shared caches follow where the target has no row yet; a conflicting old row is only a cache. */
export async function renumberPriceCaches(db: DbInterface, from: string, to: string): Promise<void> {
  await db.run(
    `UPDATE price_cache o SET set_number = $2 WHERE o.set_number = $1 AND NOT EXISTS (
       SELECT 1 FROM price_cache n WHERE n.set_number = $2 AND n.condition = o.condition AND n.currency_code = o.currency_code
          AND n.source = o.source)`,
    [from, to],
  );
  await db.run(
    `UPDATE price_history o SET set_number = $2 WHERE o.set_number = $1 AND NOT EXISTS (
       SELECT 1 FROM price_history n WHERE n.set_number = $2 AND n.condition = o.condition
          AND n.currency_code = o.currency_code AND n.source = o.source
          AND (n.recorded_at AT TIME ZONE 'UTC')::date = (o.recorded_at AT TIME ZONE 'UTC')::date)`,
    [from, to],
  );
}
