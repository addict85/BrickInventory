import type { DbInterface } from '../../../db/database';
import { csvListed } from '../../catalog/readPort';
import type { SetsReadContract } from '../readContract';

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

/** Numbers that accounts hold, want or watch and that Rebrickable's CSV does not list. */
export async function unlistedNumbers(db: DbInterface, l: SetsReadContract): Promise<string[]> {
  const rows = await db.all<{ set_number: string }>(
    `SELECT n.set_number FROM (${l.countedSets()}) n
     WHERE NOT ${csvListed('n.set_number')}
     ORDER BY n.set_number`,
  );
  return rows.map(r => r.set_number);
}

export async function accountsWithNumber(db: DbInterface, l: SetsReadContract, setNumber: string): Promise<number[]> {
  const rows = await db.all<{ user_id: number }>(l.accountsCounting(), [setNumber]);
  return rows.map(r => Number(r.user_id));
}

/** A renumbered set keeps its own instructions; a URL the target already has is the same fact. */
export async function renumberInstructions(db: DbInterface, uid: number, from: string, to: string): Promise<void> {
  await db.run(
    `DELETE FROM instructions o WHERE o.user_id = $1 AND o.set_number = $2
        AND EXISTS (SELECT 1 FROM instructions n WHERE n.user_id = $1 AND n.set_number = $3 AND n.url = o.url)`,
    [uid, from, to],
  );
  await db.run('UPDATE instructions SET set_number = $3 WHERE user_id = $1 AND set_number = $2', [uid, from, to]);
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
