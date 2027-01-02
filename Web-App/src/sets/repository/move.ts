import type { DbInterface } from '../../../db/database';
import { setAcquisitionsTable, setsTable } from '../../inventory/readPort';

export async function removeInstructions(tx: DbInterface, uid: number, sn: string): Promise<void> {
  await tx.run('DELETE FROM instructions WHERE user_id=$1 AND set_number=$2', [uid, sn]);
}

/** Parts and figures are copied by the inventory (src/inventory/shared.ts). Instructions are the person's own files,
 * so the target's own ones do not stand in for them: only what it already has is left out. */
export async function copyInstructions(
  tx: DbInterface,
  sn: string,
  fromValue: number,
  toValue: number,
): Promise<number> {
  return (
    (
      await tx.run(
        `INSERT INTO instructions (user_id, set_number, url, description, local_path, file_bytes)
         SELECT $1, i.set_number, i.url, i.description, i.local_path, i.file_bytes
           FROM instructions i WHERE i.user_id = $2 AND i.set_number = $3
            AND NOT EXISTS (SELECT 1 FROM instructions t
                             WHERE t.user_id = $1 AND t.set_number = i.set_number AND t.url = i.url)`,
        [toValue, fromValue, sn],
      )
    ).changes ?? 0
  );
}

/** Columns written out: a star silently loses a deleted column. */
export function setRow(tx: DbInterface, uid: number, sn: string) {
  return tx.get<{ id: number; added_at: string }>(
    `SELECT id, user_id, set_number, added_at, updated_at, storage_id FROM ${setsTable()} sets WHERE user_id=$1 AND set_number=$2`,
    [uid, sn],
  );
}

export type SetEntry = {
  id: number;
  quantity: number;
  purchase_price: number | null;
  condition: string;
  created_at: string;
  price_estimated: boolean;
  currency: string;
};

export function moveEntriesTo(tx: DbInterface, uid: number, sn: string): Promise<SetEntry[]> {
  return tx.all<SetEntry>(
    `SELECT id, quantity, purchase_price, COALESCE(condition,'N') AS condition, created_at, price_estimated, currency
       FROM ${setAcquisitionsTable()} set_acquisitions WHERE user_id=$1 AND set_number=$2
      ORDER BY created_at ASC, id ASC`,
    [uid, sn],
  );
}
