import type { DbInterface } from '../../../db/database';
import { cursorBatches } from '../../../db/cursor';
import { acquisitionDaySql } from '../readPort';
import type { InventoryReadContract } from '../readContract';
import {
  partViewJoin,
  minifigViewJoin,
  PART,
  MINIFIG,
  blMappingTable,
  blMappingCustomTable,
} from '../../catalog/readPort';

// One row per acquisition in one query instead of one per part.
const partsCsvSql = (l: InventoryReadContract) => `
  SELECT p.part_number,
         -- One row per acquisition, so the quantity is the acquisition's; without
         -- one it is 0 rather than empty, as in the sets export.
         COALESCE(a.quantity, 0) AS quantity,
         p.color_id,
         COALESCE(${PART.colorName},'') AS color_name,
         a.unit_price,
         COALESCE(a.condition, 'N') AS condition,
         CASE WHEN a.id IS NULL THEN ''
              ELSE TO_CHAR(${acquisitionDaySql('a')}, 'YYYY-MM-DD') END AS acquired_at
    FROM parts p
    LEFT JOIN ${l.partAcquisitions('= $1')} a
           ON a.user_id = p.user_id
          AND a.part_number = p.part_number
          AND a.color_id = p.color_id
    ${partViewJoin('p.user_id', 'p.part_number', 'p.color_id')}
   WHERE p.user_id = $1 AND p.source = 'manual'
   ORDER BY ${PART.name} ASC, p.part_number ASC, a.created_at ASC, a.id ASC`;

// An acquisition WITHOUT a price gets an empty field, not the price of the
// figure row — hence `a.id IS NULL` instead of COALESCE over the values.
const figsCsvSql = (l: InventoryReadContract) => `
  SELECT f.fig_number,
         -- The BrickLink number from the shared mapping; an empty field means
         -- "no different number", which the mapping stores as an empty bl_id.
         COALESCE(CASE WHEN ze.rb_id IS NULL THEN z.bl_id ELSE NULLIF(ze.bl_id, f.fig_number) END, '') AS bl_fig_number,
         -- Quantity, price and condition come from the acquisition only, as in
         -- partsCsvSql: the figure row no longer carries them.
         COALESCE(a.quantity, 0) AS quantity,
         a.unit_price,
         COALESCE(a.condition, 'N') AS condition,
         CASE WHEN a.id IS NULL THEN ''
              ELSE TO_CHAR(${acquisitionDaySql('a')}, 'YYYY-MM-DD') END AS acquired_at
    FROM minifigs f
    LEFT JOIN ${blMappingTable()} z ON z.type = 'fig' AND z.rb_id = f.fig_number
    LEFT JOIN ${blMappingCustomTable()} ze ON ze.user_id = f.user_id AND ze.type = 'fig' AND ze.rb_id = f.fig_number
    LEFT JOIN ${l.figAcquisitions('= $1')} a
           ON a.user_id = f.user_id AND a.fig_number = f.fig_number
    ${minifigViewJoin('f.user_id', 'f.fig_number')}
   WHERE f.user_id = $1 AND f.source = 'manual'
   ORDER BY ${MINIFIG.name} ASC, f.fig_number ASC, a.created_at ASC, a.id ASC`;

type CsvRow = Record<string, unknown> & { unit_price: number | null };

/** In batches through a cursor: inside a transaction. */
export function partsCsvBatches(db: DbInterface, l: InventoryReadContract, uid: number) {
  return cursorBatches<CsvRow>(db, partsCsvSql(l), [uid]);
}

export function minifigsCsvBatches(db: DbInterface, l: InventoryReadContract, uid: number) {
  return cursorBatches<CsvRow>(db, figsCsvSql(l), [uid]);
}
