import { quantityFrom, subsetFrom } from '../readPort';
import type { InventoryReadContract } from '../readContract';
import type { DbInterface } from '../../../db/database';
import { sharedInstructionsTable } from '../../instructions/readPort';

export function setNumbers(db: DbInterface, l: InventoryReadContract, uids: number[]) {
  return db.get<{ total_sets: string; total_quantity: string }>(
    `SELECT COUNT(DISTINCT s.set_number) AS total_sets,
                   COALESCE(SUM(${quantityFrom()}), 0) AS total_quantity
              FROM ${l.setHoldings('= ANY($1)')} s
              ${l.setQuantityJoin('s', 'sm', '= ANY($1)')}
             WHERE s.user_id = ANY($1)`,
    [uids],
  );
}

export function instructionNumbers(db: DbInterface, l: InventoryReadContract, uids: number[], own: number[]) {
  return db.get<{ total_instructions: string }>(
    `
      SELECT
        (SELECT COUNT(*) FROM ${sharedInstructionsTable()} si
           JOIN ${l.setHoldings('= ANY($1)')} s ON s.set_number = si.set_number) +
        (SELECT COUNT(*) FROM ${l.instructions('= ANY($2)')} i) AS total_instructions`,
    [uids, own],
  );
}

export function partsInInventory(db: DbInterface, l: InventoryReadContract, uids: number[]) {
  return db.get<{ t: string | null }>(
    `SELECT SUM(${subsetFrom('p', 'part')}*${quantityFrom('sm', 1)}) AS t
              FROM parts p ${l.setQuantityJoin('p', 'sm', '= ANY($1)')} ${l.quantityJoin('p', 'part', 'tm', '= ANY($1)')}
             WHERE p.user_id = ANY($1)`,
    [uids],
  );
}

/** Only the individually captured parts, for the breakdown "from sets · individually". */
export function partsSingle(db: DbInterface, l: InventoryReadContract, uids: number[]) {
  return db.get<{ t: string | null }>(
    `SELECT SUM(${subsetFrom('p', 'part')}*${quantityFrom('sm', 1)}) AS t
              FROM parts p ${l.setQuantityJoin('p', 'sm', '= ANY($1)')} ${l.quantityJoin('p', 'part', 'tm', '= ANY($1)')}
             WHERE p.user_id = ANY($1) AND p.source = 'manual'`,
    [uids],
  );
}

export function minifigsInInventory(db: DbInterface, l: InventoryReadContract, uids: number[]) {
  return db.get<{ t: string | null }>(
    `SELECT SUM(${subsetFrom('m', 'fig')}*${quantityFrom('sm', 1)}) AS t
              FROM minifigs m ${l.setQuantityJoin('m', 'sm', '= ANY($1)')} ${l.quantityJoin('m', 'fig', 'tm', '= ANY($1)')}
             WHERE m.user_id = ANY($1)`,
    [uids],
  );
}
