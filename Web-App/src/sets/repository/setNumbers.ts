import type { DbInterface, Hit } from '../../../db/database';

/** Rebrickable's CSV lists the set: no API call needed to know the number. */
export function rebrickableListed(db: DbInterface, setNumber: string) {
  return db.get<Hit>(`SELECT 1 AS da FROM rb_sets WHERE set_num = $1 AND source = 'csv'`, [setNumber]);
}

export function csvLoaded(db: DbInterface) {
  return db.get<Hit>(`SELECT 1 AS da FROM rb_sets WHERE source = 'csv' LIMIT 1`);
}

export async function aliasTarget(db: DbInterface, alias: string): Promise<string | null> {
  return (
    (await db.get<{ set_number: string }>('SELECT set_number FROM set_aliases WHERE alias = $1', [alias]))
      ?.set_number ?? null
  );
}

/** The first decision stays: a second source must not move an alias that accounts already followed. */
export function rememberAlias(db: DbInterface, alias: string, setNumber: string, source: string) {
  return db.run(
    `INSERT INTO set_aliases (alias, set_number, source) VALUES ($1, $2, $3) ON CONFLICT (alias) DO NOTHING`,
    [alias, setNumber, source],
  );
}

/** Brickset's image only where neither Rebrickable's CSV nor an earlier fetch has one. */
export function imageWhereMissing(db: DbInterface, setNumber: string, imageUrl: string) {
  return db.run(
    `INSERT INTO set_catalog (set_number, image_url)
     SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM rb_sets WHERE set_num = $1 AND COALESCE(set_img_url, '') = '')
     ON CONFLICT (set_number) DO UPDATE SET image_url = COALESCE(set_catalog.image_url, EXCLUDED.image_url)`,
    [setNumber, imageUrl],
  );
}

/** Numbers that accounts hold, want or watch and that Rebrickable's CSV does not list. */
export async function unlistedNumbers(db: DbInterface): Promise<string[]> {
  const rows = await db.all<{ set_number: string }>(
    `SELECT DISTINCT n.set_number FROM (
       SELECT set_number FROM sets UNION SELECT set_number FROM wanted UNION SELECT set_number FROM price_alerts
     ) n
     WHERE NOT EXISTS (SELECT 1 FROM rb_sets r WHERE r.set_num = n.set_number AND r.source = 'csv')
     ORDER BY n.set_number`,
  );
  return rows.map(r => r.set_number);
}

export async function accountsWithNumber(db: DbInterface, setNumber: string): Promise<number[]> {
  const rows = await db.all<{ user_id: number }>(
    `SELECT user_id FROM sets WHERE set_number = $1
     UNION SELECT user_id FROM wanted WHERE set_number = $1
     UNION SELECT user_id FROM price_alerts WHERE set_number = $1 ORDER BY 1`,
    [setNumber],
  );
  return rows.map(r => Number(r.user_id));
}

export interface Renumbered {
  sets: number;
  merged_sets: number;
  acquisitions: number;
  merged_acquisitions: number;
  wanted: number;
  alerts: number;
  kept_alerts: number;
  kept_wanted: number;
}

/** One account, in the caller's transaction. Acquisitions of the same day, condition and price
 * merge their quantities (the unique index would refuse two rows); parts and figures of the
 * set are catalog copies, so a duplicate at the target is the same fact. Wanted rows and alerts
 * that already exist at the target stay under the old number rather than overwrite a choice. */
export async function renumberAccount(db: DbInterface, uid: number, from: string, to: string): Promise<Renumbered> {
  const r: Renumbered = {
    sets: 0,
    merged_sets: 0,
    acquisitions: 0,
    merged_acquisitions: 0,
    wanted: 0,
    alerts: 0,
    kept_alerts: 0,
    kept_wanted: 0,
  };
  const target = await db.get<{ id: number }>('SELECT id FROM sets WHERE user_id = $1 AND set_number = $2', [uid, to]);
  const source = await db.get<{ id: number }>('SELECT id FROM sets WHERE user_id = $1 AND set_number = $2', [
    uid,
    from,
  ]);
  if (source && !target) {
    await db.run('UPDATE sets SET set_number = $3, updated_at = now() WHERE user_id = $1 AND set_number = $2', [
      uid,
      from,
      to,
    ]);
    r.sets = 1;
  }
  if (source && target) {
    await db.run(
      `UPDATE sets t SET added_at = LEAST(t.added_at, s.added_at), storage_id = COALESCE(t.storage_id, s.storage_id),
              updated_at = now()
         FROM sets s WHERE t.id = $1 AND s.id = $2`,
      [target.id, source.id],
    );
    r.merged_sets = 1;
  }
  const merged = await db.all<{ id: number }>(
    `UPDATE set_acquisitions t SET quantity = t.quantity + s.quantity
       FROM set_acquisitions s
      WHERE s.user_id = $1 AND s.set_number = $2 AND t.user_id = $1 AND t.set_number = $3
        AND COALESCE(t.day, (t.created_at AT TIME ZONE 'UTC')::date) = COALESCE(s.day, (s.created_at AT TIME ZONE 'UTC')::date)
        AND t.condition = s.condition AND t.price_estimated = s.price_estimated AND t.currency = s.currency
        AND COALESCE(t.purchase_price, -1) = COALESCE(s.purchase_price, -1)
     RETURNING s.id`,
    [uid, from, to],
  );
  if (merged.length) await db.run('DELETE FROM set_acquisitions WHERE id = ANY($1)', [merged.map(m => Number(m.id))]);
  r.merged_acquisitions = merged.length;
  r.acquisitions = (
    await db.run('UPDATE set_acquisitions SET set_number = $3 WHERE user_id = $1 AND set_number = $2', [uid, from, to])
  ).changes;
  for (const [table, key] of [
    ['parts', 'part_number = o.part_number AND n.color_id = o.color_id'],
    ['minifigs', 'fig_number = o.fig_number'],
    ['instructions', 'url = o.url'],
  ] as const) {
    await db.run(
      `DELETE FROM ${table} o WHERE o.user_id = $1 AND o.set_number = $2
          AND EXISTS (SELECT 1 FROM ${table} n WHERE n.user_id = $1 AND n.set_number = $3 AND n.${key})`,
      [uid, from, to],
    );
    await db.run(`UPDATE ${table} SET set_number = $3 WHERE user_id = $1 AND set_number = $2`, [uid, from, to]);
  }
  r.wanted = (
    await db.run(
      `UPDATE wanted o SET set_number = $3 WHERE o.user_id = $1 AND o.set_number = $2
          AND NOT EXISTS (SELECT 1 FROM wanted n WHERE n.user_id = $1 AND n.set_number = $3 AND n.condition = o.condition)`,
      [uid, from, to],
    )
  ).changes;
  r.kept_wanted = (await db.all('SELECT 1 FROM wanted WHERE user_id = $1 AND set_number = $2', [uid, from])).length;
  r.alerts = (
    await db.run(
      `UPDATE price_alerts o SET set_number = $3 WHERE o.user_id = $1 AND o.set_number = $2
          AND NOT EXISTS (SELECT 1 FROM price_alerts n WHERE n.user_id = $1 AND n.set_number = $3 AND n.condition = o.condition)`,
      [uid, from, to],
    )
  ).changes;
  r.kept_alerts = (
    await db.all('SELECT 1 FROM price_alerts WHERE user_id = $1 AND set_number = $2', [uid, from])
  ).length;
  // Last: everything that pointed at the old row has moved to the target.
  if (source && target) await db.run('DELETE FROM sets WHERE id = $1', [source.id]);
  return r;
}

/** Shared caches follow where the target has no row yet; a conflicting old row is only a cache. */
/** `dropCaptureRow` only in the system frame: under row security other accounts' holdings are invisible. */
export async function renumberShared(
  db: DbInterface,
  from: string,
  to: string,
  dropCaptureRow: boolean,
): Promise<void> {
  await db.run(
    `UPDATE price_cache o SET set_number = $2 WHERE o.set_number = $1 AND NOT EXISTS (
       SELECT 1 FROM price_cache n WHERE n.set_number = $2 AND n.condition = o.condition AND n.currency_code = o.currency_code)`,
    [from, to],
  );
  await db.run(
    `UPDATE price_history o SET set_number = $2 WHERE o.set_number = $1 AND NOT EXISTS (
       SELECT 1 FROM price_history n WHERE n.set_number = $2 AND n.condition = o.condition
          AND n.currency_code = o.currency_code
          AND (n.recorded_at AT TIME ZONE 'UTC')::date = (o.recorded_at AT TIME ZONE 'UTC')::date)`,
    [from, to],
  );
  await db.run(
    `UPDATE shared_instructions o SET set_number = $2 WHERE o.set_number = $1 AND NOT EXISTS (
       SELECT 1 FROM shared_instructions n WHERE n.set_number = $2 AND n.url = o.url)`,
    [from, to],
  );
  await db.run('UPDATE image_wanted SET set_number = $2 WHERE set_number = $1', [from, to]);
  // The capture row of the old number would show the set twice in the catalog once nobody holds it.
  if (!dropCaptureRow) return;
  await db.run(
    `DELETE FROM rb_sets r WHERE r.set_num = $1 AND r.source = 'api'
        AND NOT EXISTS (SELECT 1 FROM sets WHERE set_number = $1)
        AND NOT EXISTS (SELECT 1 FROM wanted WHERE set_number = $1)
        AND NOT EXISTS (SELECT 1 FROM price_alerts WHERE set_number = $1)`,
    [from],
  );
}

export function rememberedBarcode(db: DbInterface, barcode: string) {
  return db.get<{ set_number: string; source: string }>(
    'SELECT set_number, source FROM barcode_sets WHERE barcode = $1',
    [barcode],
  );
}

/** A later checked answer replaces an earlier one: it is the newer word of the sources. */
export function rememberBarcode(db: DbInterface, barcode: string, setNumber: string, source: string) {
  return db.run(
    `INSERT INTO barcode_sets (barcode, set_number, source) VALUES ($1, $2, $3)
     ON CONFLICT (barcode) DO UPDATE SET set_number = EXCLUDED.set_number, source = EXCLUDED.source, created_at = now()`,
    [barcode, setNumber, source],
  );
}
