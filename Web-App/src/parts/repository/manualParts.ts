import type { DbInterface } from '../../../db/database';
import type { EntryRow } from '../../inventory/readPort';
import type { Columns } from '../../../db/rows';
import { partAcquisitionsTable, partsTable } from '../../inventory/readPort';
import { rbColorsTable } from '../../catalog/readPort';

/** Price and condition live in the LATEST acquisition, the stock row only holds the key —
 * the quantity is the sum of the acquisitions. */

export function manualPartRow(
  db: DbInterface,
  uid: number,
  partNumber: string,
  colorId: number,
): Promise<{ id: number } | undefined> {
  return db.get<Columns<'parts', 'id'>>(
    `SELECT id FROM ${partsTable()} parts WHERE user_id=$1 AND part_number=$2 AND color_id=$3 AND source='manual'`,
    [uid, partNumber, colorId],
  );
}

export function manualPartWithCondition(db: DbInterface, uid: number, partNumber: string, colorId: number) {
  return db.get<{ id: number; condition: string | null; version: string }>(
    `SELECT p.id, p.version::text AS version,
            (SELECT a.condition FROM ${partAcquisitionsTable()} a
              WHERE a.user_id = p.user_id AND a.part_number = p.part_number
                AND a.color_id = p.color_id
              ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS condition
       FROM ${partsTable()} p
      WHERE p.user_id=$1 AND p.part_number=$2 AND p.color_id=$3 AND p.source='manual'`,
    [uid, partNumber, colorId],
  );
}

/** Holds the row until the caller's transaction ends: every write path moves the version through a
 * trigger on this row, so it waits here instead of landing between an If-Match check and the write. */
export function lockedPartVersion(db: DbInterface, uid: number, partNumber: string, colorId: number) {
  return db.get<{ version: string }>(
    `SELECT version::text AS version FROM ${partsTable()} parts
      WHERE user_id=$1 AND part_number=$2 AND color_id=$3 AND source='manual' FOR UPDATE`,
    [uid, partNumber, colorId],
  );
}

/** The Rebrickable number for a typed BrickLink number, else the typed one (migration 0152). */
export async function partNumberFromBl(db: DbInterface, uid: number, typed: string): Promise<string> {
  return (await db.get<{ n: string }>('SELECT part_number_from_bl($1, $2) AS n', [uid, typed]))?.n || typed;
}

export async function rbColorHex(db: DbInterface, colorId: number): Promise<string | null> {
  return (
    (await db.get<{ rgb: string | null }>(`SELECT rgb FROM ${rbColorsTable()} rb_colors WHERE id=$1`, [colorId]))
      ?.rgb || null
  );
}

export function partAcquisitions(db: DbInterface, uids: number[], partNumber: string, colorId: number) {
  return db.all<EntryRow>(
    `SELECT a.id, a.quantity, a.unit_price,
            COALESCE(a.condition, 'N') AS condition, a.price_estimated, a.currency,
            a.created_at, a.user_id AS owner_user_id
     FROM ${partAcquisitionsTable()} a
     WHERE a.user_id = ANY($1) AND a.part_number=$2 AND a.color_id=$3
     ORDER BY a.created_at ASC, a.id ASC`,
    [uids, partNumber, colorId],
  );
}
