import type { DbInterface } from '../../../db/database';

/** What one copy of an owned set lacks; a minifigure has no colour (color_id 0). */
export interface MissingRow {
  kind: 'part' | 'minifig';
  number: string;
  color_id: number;
  quantity: number;
}

export function missingRows(db: DbInterface, userId: number, setNumber: string) {
  return db.all<MissingRow>(
    `SELECT kind, number, color_id, quantity FROM set_missing_parts
      WHERE user_id = $1 AND set_number = $2 ORDER BY kind DESC, number, color_id`,
    [userId, setNumber],
  );
}

/** Counts the list of one copy: `uid`'s own, else the first holder's in `accounts`, in the order in which
 * reading and writing choose it (setRowInWriteField). */
export async function missingTotal(db: DbInterface, accounts: number[], uid: number, setNumber: string) {
  const r = await db.get<{ n: number }>(
    `SELECT COALESCE(SUM(quantity), 0)::int AS n FROM set_missing_parts
      WHERE set_number = $2 AND user_id = (SELECT user_id FROM sets WHERE user_id = ANY($1) AND set_number = $2
                                            ORDER BY (user_id = $3) DESC, id LIMIT 1)`,
    [accounts, setNumber, uid],
  );
  return r?.n ?? 0;
}

/** The whole list at once: whatever the new one does not name is there again. A row named twice counts once,
 * with the larger amount. The set's row stays locked, so a deletion waits; false when it is gone already. */
export async function replaceMissing(
  db: DbInterface,
  userId: number,
  setNumber: string,
  rows: MissingRow[],
): Promise<boolean> {
  const held = await db.get('SELECT 1 AS ok FROM sets WHERE user_id = $1 AND set_number = $2 FOR KEY SHARE', [
    userId,
    setNumber,
  ]);
  if (!held) return false;
  await db.run('DELETE FROM set_missing_parts WHERE user_id = $1 AND set_number = $2', [userId, setNumber]);
  if (!rows.length) return true;
  await db.run(
    `INSERT INTO set_missing_parts (user_id, set_number, kind, number, color_id, quantity)
     SELECT $1, $2, x.kind, x.number, x.color_id, MAX(x.quantity)
       FROM unnest($3::text[], $4::text[], $5::int[], $6::int[]) AS x(kind, number, color_id, quantity)
      GROUP BY x.kind, x.number, x.color_id`,
    [
      userId,
      setNumber,
      rows.map(r => r.kind),
      rows.map(r => r.number),
      rows.map(r => r.color_id),
      rows.map(r => r.quantity),
    ],
  );
  return true;
}

/** To another account; a list the target already keeps for its own copy stays as it is. */
export async function copyMissing(db: DbInterface, setNumber: string, fromId: number, toId: number) {
  await db.run(
    `INSERT INTO set_missing_parts (user_id, set_number, kind, number, color_id, quantity)
     SELECT $1, set_number, kind, number, color_id, quantity FROM set_missing_parts
      WHERE user_id = $2 AND set_number = $3
        AND NOT EXISTS (SELECT 1 FROM set_missing_parts WHERE user_id = $1 AND set_number = $3)`,
    [toId, fromId, setNumber],
  );
}

/** Every list of an account, per set number, for its export. */
export async function missingOfAccount(db: DbInterface, userId: number): Promise<Map<string, MissingRow[]>> {
  const rows = await db.all<MissingRow & { set_number: string }>(
    `SELECT set_number, kind, number, color_id, quantity FROM set_missing_parts
      WHERE user_id = $1 ORDER BY set_number, kind DESC, number, color_id`,
    [userId],
  );
  const perSet = new Map<string, MissingRow[]>();
  for (const { set_number, ...row } of rows) {
    const list = perSet.get(set_number);
    if (list) list.push(row);
    else perSet.set(set_number, [row]);
  }
  return perSet;
}
