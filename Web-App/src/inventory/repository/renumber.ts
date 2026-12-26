import type { DbInterface } from '../../../db/database';

export interface RenumberedHoldings {
  sets: number;
  merged_sets: number;
  acquisitions: number;
  merged_acquisitions: number;
}

/** In the caller's transaction. Same day, condition and price merge (the unique index would refuse two);
 * a merged source row stays until dropRenumberedSet(), since higher owners still point at it. */
export async function renumberHoldings(
  db: DbInterface,
  uid: number,
  from: string,
  to: string,
): Promise<RenumberedHoldings> {
  const r: RenumberedHoldings = { sets: 0, merged_sets: 0, acquisitions: 0, merged_acquisitions: 0 };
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
  await db.run(
    `DELETE FROM parts o WHERE o.user_id = $1 AND o.set_number = $2
        AND EXISTS (SELECT 1 FROM parts n WHERE n.user_id = $1 AND n.set_number = $3
                       AND n.part_number = o.part_number AND n.color_id = o.color_id)`,
    [uid, from, to],
  );
  await db.run('UPDATE parts SET set_number = $3 WHERE user_id = $1 AND set_number = $2', [uid, from, to]);
  await db.run(
    `DELETE FROM minifigs o WHERE o.user_id = $1 AND o.set_number = $2
        AND EXISTS (SELECT 1 FROM minifigs n WHERE n.user_id = $1 AND n.set_number = $3 AND n.fig_number = o.fig_number)`,
    [uid, from, to],
  );
  await db.run('UPDATE minifigs SET set_number = $3 WHERE user_id = $1 AND set_number = $2', [uid, from, to]);
  // A list the target already keeps stays; the old one then goes with its set row.
  await db.run(
    `UPDATE set_missing_parts SET set_number = $3 WHERE user_id = $1 AND set_number = $2
        AND NOT EXISTS (SELECT 1 FROM set_missing_parts n WHERE n.user_id = $1 AND n.set_number = $3)`,
    [uid, from, to],
  );
  return r;
}

/** Last step of a renumbering: a merged source row goes once everything that pointed at it has moved
 * (the foreign keys cascade). After a plain move nothing is left under the old number. */
export function dropRenumberedSet(db: DbInterface, uid: number, from: string) {
  return db.run('DELETE FROM sets WHERE user_id = $1 AND set_number = $2', [uid, from]);
}
