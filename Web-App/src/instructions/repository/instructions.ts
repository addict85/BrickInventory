import type { DbInterface, Hit } from '../../../db/database';
import type { InstructionsReadContract } from '../readContract';
import { jobsTable } from '../../jobQueue/readPort';

export interface InstructionRow {
  id: number;
  set_number: string;
  url: string;
  description: string | null;
  local_path: string | null;
  fetched_at: Date | null;
}

export function countInstructions(db: DbInterface, setNumber: string) {
  return db.get<{ c: string }>('SELECT COUNT(*) as c FROM shared_instructions WHERE set_number = $1', [setNumber]);
}

export function instructionsForSet(db: DbInterface, setNumber: string) {
  return db.all<InstructionRow>('SELECT * FROM shared_instructions WHERE set_number = $1', [setNumber]);
}

export function deleteInstructionsForSet(db: DbInterface, setNumber: string) {
  return db.run('DELETE FROM shared_instructions WHERE set_number = $1', [setNumber]);
}

export function hasBrickinstructions(db: DbInterface, setNumber: string) {
  return db.get<Hit>("SELECT 1 FROM shared_instructions WHERE set_number = $1 AND url LIKE '%brickinstructions%'", [
    setNumber,
  ]);
}

export function storeInstruction(
  db: DbInterface,
  setNumber: string,
  url: string,
  description: string | null,
  localPath: string | null,
) {
  return db.run(
    'INSERT INTO shared_instructions (set_number,url,description,local_path) VALUES ($1,$2,$3,$4) ON CONFLICT (set_number,url) DO NOTHING',
    [setNumber, url, description, localPath],
  );
}

export function setInstructionFile(db: DbInterface, localPath: string, setNumber: string) {
  return db.run('UPDATE shared_instructions SET local_path = $1 WHERE set_number = $2 AND local_path IS NULL', [
    localPath,
    setNumber,
  ]);
}

export async function setsWithoutInstructionFetch(db: DbInterface, l: InstructionsReadContract): Promise<string[]> {
  const rows = await db.all<{ set_number: string }>(
    `SELECT DISTINCT s.set_number FROM ${l.setHoldings()} s
     WHERE NOT EXISTS (SELECT 1 FROM shared_instructions si WHERE si.set_number = s.set_number)
       AND NOT EXISTS (SELECT 1 FROM ${jobsTable()} a WHERE a.dedupe_key = 'instructions:' || s.set_number
                         AND a.status IN ('pending', 'running', 'done'))`,
  );
  return rows.map(r => r.set_number);
}

/** A renumbered set keeps its shared instructions; a URL the target already has stays as the old row. */
export function renumberShared(db: DbInterface, from: string, to: string) {
  return db.run(
    `UPDATE shared_instructions o SET set_number = $2 WHERE o.set_number = $1 AND NOT EXISTS (
       SELECT 1 FROM shared_instructions n WHERE n.set_number = $2 AND n.url = o.url)`,
    [from, to],
  );
}
